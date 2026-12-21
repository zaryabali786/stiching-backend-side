import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { TooManyRequestsError } from '../utils/errors.js';
import { count, hit, clear } from '../utils/attempt-guard.js';

const tooMany = (message) => (req, res) =>
  res.status(429).json({ success: false, statusCode: 429, message });

const byIp = (req) => ipKeyGenerator(req.ip || '');
const byUser = (req) => req.userId || byIp(req);

const limiter = ({ windowMs, limit, message, keyGenerator = byIp }) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator,
    handler: tooMany(message),
    // behind nginx the proxy header is read (app.set('trust proxy')); a missing header is not an error worth failing a request over
    validate: { xForwardedForHeader: false, trustProxy: false },
  });

const MINUTE = 60_000;

/** Per address: slows down guessing and floods on the open sign-in endpoints. */
export const loginLimiter = limiter({ windowMs: 15 * MINUTE, limit: 40, message: 'Too many sign-in attempts. Please try again in a few minutes.' });
export const registerLimiter = limiter({ windowMs: 60 * MINUTE, limit: 10, message: 'Too many accounts were created from this connection. Please try again later.' });
export const resetEmailLimiter = limiter({ windowMs: 60 * MINUTE, limit: 10, message: 'Too many reset requests. Please try again later.' });
export const resetPasswordLimiter = limiter({ windowMs: 15 * MINUTE, limit: 20, message: 'Too many attempts. Please try again in a few minutes.' });
export const refreshLimiter = limiter({ windowMs: 15 * MINUTE, limit: 300, message: 'Too many requests. Please try again in a few minutes.' });
export const codeLimiter = limiter({ windowMs: 60 * MINUTE, limit: 20, message: 'Too many requests. Please try again in a while.' });
export const changePasswordLimiter = limiter({ windowMs: 15 * MINUTE, limit: 10, message: 'Too many attempts. Please try again in a few minutes.', keyGenerator: byUser });

/** Per signed-in user (after `authenticate`): a flood from one account cannot slow everybody else down. */
export const userLimiter = limiter({ windowMs: MINUTE, limit: 600, message: 'You are sending too many requests. Please slow down.', keyGenerator: byUser });
/** Public address lists: answered from this server's cache, so a generous allowance per address. */
export const geoLimiter = limiter({ windowMs: MINUTE, limit: 240, message: 'Too many requests. Please try again in a moment.' });
/** Uploads are heavy: far fewer per minute. */
export const uploadLimiter = limiter({ windowMs: MINUTE, limit: 40, message: 'You are uploading too fast. Please wait a moment.', keyGenerator: byUser });
const UPLOAD_PATH = /(voice-upload|parcel-media|\/media$|\/image$|\/icon$|\/attachments?$|\/evidence$)/i;
/** Applies the stricter upload limit to the routes that take files. */
export const uploadPathLimiter = (req, res, next) => (req.method === 'POST' && UPLOAD_PATH.test(req.path) ? uploadLimiter(req, res, next) : next());

// ───────── password sign-in: lock a guessing attack out, per address+email and per email ─────────

const FAIL_WINDOW_SEC = 15 * 60;
const MAX_FAILS_PER_IP_EMAIL = 5;
const MAX_FAILS_PER_EMAIL = 15; // all addresses together: high enough that a stranger cannot easily lock a real customer out
const keys = (email, ip) => [`login:ipemail:${ip}:${email}`, `login:email:${email}`];

const normaliseEmail = (e) => String(e || '').trim().toLowerCase().slice(0, 254);

/** Throws 429 while this email (from this address) has too many recent failures. */
export const assertSignInAllowed = async (email, ip) => {
  const e = normaliseEmail(email);
  const [perIp, perEmail] = keys(e, ip || '');
  if ((await count(perIp)) >= MAX_FAILS_PER_IP_EMAIL || (await count(perEmail)) >= MAX_FAILS_PER_EMAIL) {
    throw new TooManyRequestsError('Too many failed sign-in attempts. Please wait 15 minutes, or reset your password.');
  }
};

export const recordSignInFailure = async (email, ip) => {
  const e = normaliseEmail(email);
  await Promise.all(keys(e, ip || '').map((key) => hit(key, FAIL_WINDOW_SEC)));
};

export const recordSignInSuccess = async (email, ip) => {
  const e = normaliseEmail(email);
  await clear(keys(e, ip || '')[0]);
};

/** A small per-email allowance for things that send an email (password reset), so one inbox cannot be flooded. Returns true when allowed. */
export const allowEmailSend = async (kind, email, max, windowSec = 3600) => (await hit(`send:${kind}:${normaliseEmail(email)}`, windowSec)) <= max;
