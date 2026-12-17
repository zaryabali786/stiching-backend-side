import helmet from 'helmet';
import { config } from '../config/env.js';

/**
 * Which websites and apps may call this API from a browser. Server-to-server calls (webhooks, curl) send no Origin header and are
 * not affected. Add more with CORS_ORIGINS="https://a.example.com,https://b.example.com" in the server .env.
 */
const PHONE_APP_ORIGINS = ['capacitor://localhost', 'ionic://localhost', 'https://localhost', 'http://localhost'];
/** While developing (never in production) any port on this computer may call the API, whichever one `ng serve` picked. */
const DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const strip = (u) => String(u || '').trim().replace(/\/$/, '');

export const allowedOrigins = () => {
  const list = new Set([
    strip(config.urls.clientApp),
    strip(config.urls.adminApp),
    'https://client.stitchnship.com',
    'https://admin.stitchnship.com',
    ...PHONE_APP_ORIGINS,
    ...String(process.env.CORS_ORIGINS || '').split(',').map(strip),
  ]);
  list.delete('');
  return list;
};

/** Public endpoints that brand storefronts (any shop domain) call from their own pages. */
const OPEN_CORS_PATHS = [/^\/api\/shopify\/atelier\/?$/];

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const HEADERS = ['Content-Type', 'Authorization', 'X-Partner-Id'];

/** Options for the `cors` package, decided per request. */
export const corsOptionsDelegate = (req, callback) => {
  const origin = req.headers.origin;
  const open = OPEN_CORS_PATHS.some((re) => re.test(req.path || req.url || ''));
  const ok = !origin || open || allowedOrigins().has(strip(origin)) || (config.nodeEnv !== 'production' && DEV_ORIGIN.test(strip(origin)));
  callback(null, { origin: ok ? (open ? '*' : origin || false) : false, methods: METHODS, allowedHeaders: HEADERS, maxAge: 600 });
};

/** For Socket.IO: the same list of origins. */
export const socketCors = {
  origin: (origin, callback) => callback(null, !origin || allowedOrigins().has(strip(origin)) || (config.nodeEnv !== 'production' && DEV_ORIGIN.test(strip(origin)))),
  methods: ['GET', 'POST'],
};

/**
 * Safe headers for a JSON API. The framing and CSP rules are left to the pages that need them: the Shopify admin page sets its own
 * `frame-ancestors` (shopify-app.controller.js), and this API serves no pages of its own that need a strict CSP.
 */
export const securityHeaders = helmet({
  contentSecurityPolicy: false,
  frameguard: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'no-referrer' },
  hsts: { maxAge: 63072000, includeSubDomains: true },
});
