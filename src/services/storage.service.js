import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../config/supabase.js';
import { BadRequestError } from '../utils/errors.js';

const BUCKET = 'evidence';
const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = /^(image\/(png|jpe?g|webp|gif|heic)|video\/(mp4|quicktime|webm))$/;

/**
 * What a file really is, from its first bytes (the type a browser or app declares is only a claim). Returns a MIME type or null.
 * Used so a script or web page cannot be stored in a public bucket under an image name.
 */
export const sniffMime = (buf) => {
  if (!buf || buf.length < 12) return null;
  const hex = (from, to) => buf.subarray(from, to).toString('hex');
  const ascii = (from, to) => buf.subarray(from, to).toString('latin1');
  if (hex(0, 8) === '89504e470d0a1a0a') return 'image/png';
  if (hex(0, 3) === 'ffd8ff') return 'image/jpeg';
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (hex(0, 4) === '1a45dfa3') return 'video/webm';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (/^(heic|heix|hevc|hevx|mif1|msf1|heim|heis)$/.test(brand)) return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  return null;
};

/** The declared type must be what the bytes really are (a .jpg is a JPEG, not HTML). */
const assertBytesMatch = (mime, buffer) => {
  const real = sniffMime(buffer);
  const want = String(mime).toLowerCase().replace('image/jpg', 'image/jpeg');
  const sameFamily = real && (real === want || (real.startsWith('video/') && want.startsWith('video/') && real !== 'video/webm' && want !== 'video/webm'));
  if (!sameFamily) throw new BadRequestError('This file is not what it claims to be. Upload a real photo, video or PDF.');
};

/**
 * Upload data-URL encoded files (e.g. "data:image/jpeg;base64,....") to Supabase Storage.
 * @param {string} folder e.g. `issues/<orderId>`
 * @param {{ name?: string, dataUrl: string }[]} files
 * @returns {Promise<{ url: string, path: string, type: string, name: string }[]>}
 */
export const uploadDataUrls = async (folder, files = []) => {
  const uploaded = [];
  for (const file of files.slice(0, 6)) {
    const match = /^data:([\w/+.-]+);base64,(.+)$/.exec(file?.dataUrl || '');
    if (!match) throw new BadRequestError('Each file must be a base64 data URL.');
    const [, mime, base64] = match;
    if (!ALLOWED.test(mime)) throw new BadRequestError(`File type ${mime} is not allowed. Use a photo or a short video.`);

    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length > MAX_BYTES) throw new BadRequestError('Each file must be smaller than 8 MB.');
    assertBytesMatch(mime, buffer);

    const ext = mime.split('/')[1].replace('quicktime', 'mov').replace('jpeg', 'jpg');
    const path = `${folder}/${randomUUID()}.${ext}`;
    const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, buffer, { contentType: mime, upsert: false });
    if (error) throw new BadRequestError(`Upload failed: ${error.message}`);

    const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);
    uploaded.push({ url: data.publicUrl, path, type: mime.startsWith('video') ? 'video' : 'image', name: file.name || path });
  }
  return uploaded;
};

// ─────────── Private documents (brand invoices, forwarded-email attachments) ───────────

const DOCS_BUCKET = 'documents';
const DOC_TYPES = /^(application\/pdf|image\/(png|jpe?g|webp|gif|heic))$/;
const DOC_EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic' };

/** True for the file types we can store and read as an invoice (PDF or image). */
export const isDocumentType = (mime) => DOC_TYPES.test(String(mime || '').toLowerCase());

/**
 * Store a buffer in the private documents bucket.
 * @returns {Promise<{ path: string, name: string, type: string, size: number }>}
 */
export const uploadDocumentBuffer = async (folder, buffer, mime, name = 'document') => {
  const type = String(mime || '').toLowerCase();
  if (!isDocumentType(type)) throw new BadRequestError('Upload a PDF or a photo/screenshot of the invoice.');
  if (buffer.length > MAX_BYTES) throw new BadRequestError('The file must be smaller than 8 MB.');
  assertBytesMatch(type, buffer);
  const path = `${folder}/${randomUUID()}.${DOC_EXT[type] || 'bin'}`;
  const { error } = await supabaseAdmin.storage.from(DOCS_BUCKET).upload(path, buffer, { contentType: type, upsert: false });
  if (error) throw new BadRequestError(`Upload failed: ${error.message}`);
  return { path, name: String(name).slice(0, 160), type, size: buffer.length };
};

/** Parse a "data:<mime>;base64,..." string into { mime, buffer }. */
export const decodeDataUrl = (dataUrl) => {
  // optional media-type parameters, e.g. "data:audio/webm;codecs=opus;base64,..."
  const match = /^data:([\w/+.-]+)(?:;[\w=.+-]+)*;base64,(.+)$/s.exec(dataUrl || '');
  if (!match) throw new BadRequestError('The file must be a base64 data URL.');
  return { mime: match[1].toLowerCase(), buffer: Buffer.from(match[2], 'base64') };
};

/** Short-lived link to a private document (null when it can't be signed). */
export const signedDocumentUrl = async (path, expiresIn = 3600) => {
  if (!path) return null;
  const { data, error } = await supabaseAdmin.storage.from(DOCS_BUCKET).createSignedUrl(path, expiresIn);
  return error ? null : data.signedUrl;
};

/** Add a signed `url` to a stored { path, ... } document. */
export const withSignedUrl = async (doc) => (doc?.path ? { ...doc, url: await signedDocumentUrl(doc.path) } : doc ?? null);

// ─────────── Catalogue pictures (public bucket) ───────────

const IMAGE_ONLY = /^data:image\/(png|jpe?g|webp|gif);base64,/;

/** Upload one catalogue image (data URL) to the public bucket. @returns {{ url: string, path: string }} */
export const uploadCatalogueImage = async (folder, file) => {
  if (!IMAGE_ONLY.test(file?.dataUrl || '')) throw new BadRequestError('Upload a JPG, PNG or WebP picture.');
  const [uploaded] = await uploadDataUrls(folder, [file]);
  return { url: uploaded.url, path: uploaded.path };
};

// ─────────── Icons and illustrations for home page cards (public bucket; PNG with transparency, WebP, JPG, GIF or SVG) ───────────

const ICON_MAX_BYTES = 2 * 1024 * 1024;
const ICON_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };

/**
 * An SVG is a small program: it is only accepted as a plain drawing. Scripts, event handlers, embedded pages, DOCTYPE / ENTITY tricks and
 * references to other files or web addresses are refused, so the file is safe to show in an <img> and to open on its own.
 */
const LOCAL_REF = /^(#|data:image\/(?:png|jpe?g|webp|gif);base64,)/i;
/** True when any href points somewhere other than the drawing itself (#id) or a small picture stored inside it. */
const hasOutsideHref = (text) =>
  [...text.matchAll(/(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*))/gi)].some((m) => !LOCAL_REF.test((m[1] ?? m[2] ?? m[3] ?? '').trim()));

export const assertSafeSvg = (markup) => {
  const text = String(markup || '');
  const head = text.replace(/^\uFEFF/, '').replace(/<\?xml[\s\S]*?\?>/i, '').replace(/<!--[\s\S]*?-->/g, '').trimStart();
  if (!/^<svg[\s>]/i.test(head)) throw new BadRequestError('This file is not a valid SVG drawing.');
  const bad =
    /<\s*(script|foreignObject|iframe|object|embed|audio|video)\b/i.test(text) ||
    /<!(DOCTYPE|ENTITY)/i.test(text) ||
    /\son[a-z]+\s*=/i.test(text) ||
    /javascript\s*:/i.test(text) ||
    /@import/i.test(text) ||
    /url\(\s*["']?\s*(https?:|\/\/|data:(?!image\/))/i.test(text) ||
    hasOutsideHref(text);
  if (bad) throw new BadRequestError('This SVG contains something that is not allowed (scripts, links or other files). Export it again as a plain drawing.');
};

/** Upload one card icon (data URL). The transparent background of a PNG / SVG is kept. @returns {{ url: string, path: string }} */
export const uploadIconImage = async (folder, file) => {
  const match = /^data:(image\/(?:png|jpe?g|webp|gif|svg\+xml));base64,(.+)$/s.exec(file?.dataUrl || '');
  if (!match) throw new BadRequestError('Upload a PNG, SVG, WebP or JPG picture.');
  const [, mime, base64] = match;
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) throw new BadRequestError('The picture is empty.');
  if (buffer.length > ICON_MAX_BYTES) throw new BadRequestError('The picture must be smaller than 2 MB.');
  if (mime === 'image/svg+xml') assertSafeSvg(buffer.toString('utf8'));
  else assertBytesMatch(mime, buffer);
  const path = `${folder}/${randomUUID()}.${ICON_EXT[mime]}`;
  const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, buffer, { contentType: mime, upsert: false });
  if (error) throw new BadRequestError(`Upload failed: ${error.message}`);
  return { url: supabaseAdmin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, path };
};

/**
 * Save one product picture (bytes) in the public bucket under a stable name, so the same picture is stored only once.
 * @returns {Promise<string>} its public URL
 */
export const uploadPublicImage = async (folder, name, buffer, mime) => {
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(mime)) throw new Error('Unsupported picture type.');
  const ext = mime.split('/')[1].replace('jpeg', 'jpg');
  const path = `${folder}/${name}.${ext}`;
  const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, buffer, { contentType: mime, upsert: true });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  return supabaseAdmin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
};

/** Best-effort delete from a bucket; never throws (a leftover file is harmless). */
export const removeStoredFile = async (bucket, path) => {
  if (!path) return;
  try {
    await supabaseAdmin.storage.from(bucket).remove([path]);
  } catch (err) {
    console.warn('[Storage] could not remove', path, err.message);
  }
};

// ─────────── Voice notes (private bucket, served through signed URLs) ───────────

const AUDIO_TYPES = /^audio\/(webm|ogg|mp4|mpeg|mp3|wav|x-wav|x-m4a|aac|m4a)$/;
const AUDIO_EXT = { webm: 'webm', ogg: 'ogg', mp4: 'm4a', mpeg: 'mp3', mp3: 'mp3', wav: 'wav', 'x-wav': 'wav', 'x-m4a': 'm4a', aac: 'aac', m4a: 'm4a' };

/**
 * Store a voice clip. `folder` should already include the order and sender so paths can be authorised later.
 * @returns {{ path: string, mime: string, size: number }}
 */
export const uploadAudio = async (folder, dataUrl) => {
  const { mime: rawMime, buffer } = decodeDataUrl(dataUrl);
  // browsers add codec info: "audio/webm;codecs=opus" arrives as the base mime type
  const mime = rawMime.split(';')[0];
  if (!AUDIO_TYPES.test(mime)) throw new BadRequestError('That audio format is not supported.');
  if (buffer.length < 200) throw new BadRequestError('The recording is empty.');
  if (buffer.length > MAX_BYTES) throw new BadRequestError('The voice note must be smaller than 8 MB.');
  const path = `${folder}/${randomUUID()}.${AUDIO_EXT[mime.split('/')[1]] || 'webm'}`;
  const { error } = await supabaseAdmin.storage.from(DOCS_BUCKET).upload(path, buffer, { contentType: mime, upsert: false });
  if (error) throw new BadRequestError(`Upload failed: ${error.message}`);
  return { path, mime, size: buffer.length };
};

export const documentExists = async (path) => {
  const { data, error } = await supabaseAdmin.storage.from(DOCS_BUCKET).exists(path);
  return !error && !!data;
};
