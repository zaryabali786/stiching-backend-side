/**
 * Countries / states / cities for the address pickers.
 *
 * The apps used to call the free CountriesNow API straight from every phone. That API allows only a few hundred calls per address
 * and mobile networks share one address between thousands of people, so customers kept seeing "Too Many Requests". Now the apps ask
 * this server; it asks CountriesNow once per list, keeps the answer for 30 days, and when CountriesNow is down or busy it serves the
 * last good copy instead of an error.
 */
const BASE = 'https://countriesnow.space/api/v0.1';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const MAX_ENTRIES = 3000;

// only these lists may be asked for (this is not an open proxy)
const ALLOWED = new Set(['/countries/iso', '/countries/states/q', '/countries/state/cities/q', '/countries/cities/q']);
const PARAMS = new Set(['country', 'state']);

const cache = new Map(); // key -> { t, json }
const inflight = new Map();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fromUpstream(url) {
  let lastStatus = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      lastStatus = res.status;
      if (res.ok) return await res.json();
      if (res.status !== 429 && res.status < 500) break;
    } catch {
      lastStatus = 0;
    } finally {
      clearTimeout(timer);
    }
    await sleep(600 * (attempt + 1));
  }
  throw new Error(`upstream ${lastStatus}`);
}

export const getGeo = async (req, res) => {
  const path = '/' + [].concat(req.params.path ?? []).join('/');
  if (!ALLOWED.has(path)) return res.status(404).json({ success: false, statusCode: 404, message: 'Not found' });

  const qs = new URLSearchParams();
  for (const k of PARAMS) {
    const v = req.query[k];
    if (typeof v === 'string' && v && v.length <= 80) qs.set(k, v);
  }
  const query = qs.toString();
  const key = `${path}?${query}`;
  const url = `${BASE}${path}${query ? `?${query}` : ''}`;

  res.set('Cache-Control', 'public, max-age=86400');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL_MS) return res.json(hit.json);

  let p = inflight.get(key);
  if (!p) {
    p = fromUpstream(url)
      .then((json) => {
        if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value);
        cache.set(key, { t: Date.now(), json });
        return json;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  try {
    return res.json(await p);
  } catch {
    // CountriesNow is down or busy: an old copy is better than an error
    if (hit) return res.json(hit.json);
    res.set('Cache-Control', 'no-store');
    return res.status(503).json({ success: false, statusCode: 503, message: 'The address list is not available right now. You can type the value instead.' });
  }
};
