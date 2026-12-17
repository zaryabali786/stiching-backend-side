import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import apiRouter from './routes/index.js';
import { notFoundHandler, errorHandler } from './middlewares/error.middleware.js';
import { stripeWebhook } from './controllers/payment.controller.js';
import { shopifyWebhook } from './controllers/shopify.controller.js';
import { payfastIpn, payfastReturn } from './controllers/payfast.controller.js';
import { corsOptionsDelegate, securityHeaders } from './middlewares/security.middleware.js';

const app = express();

// Behind nginx the real address of the caller is in X-Forwarded-For: without this every request looks like it comes from 127.0.0.1,
// and every per-address limit would be shared by all users. TRUST_PROXY=0 turns it off (no proxy in front, e.g. local development).
const trustProxy = process.env.TRUST_PROXY ?? (process.env.NODE_ENV === 'production' ? '1' : '0');
app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
app.disable('x-powered-by');

// Middlewares
app.use(securityHeaders);
// Only our own websites and phone apps may call the API from a browser (see middlewares/security.middleware.js)
app.use(cors(corsOptionsDelegate));

// the inbound-mail webhook carries its secret in the address (?secret=): never write it to the log
morgan.token('safe-url', (req) => String(req.originalUrl || req.url).replace(/([?&](?:secret|token)=)[^&]*/gi, '$1***'));
app.use(morgan(':method :safe-url :status :response-time ms - :res[content-length]'));
// Stripe signs the exact bytes it sends: this route needs the RAW body, so it is registered before any JSON parser
app.post('/api/webhooks/stripe', express.raw({ type: 'application/json', limit: '1mb' }), stripeWebhook);
// Shopify signs the exact bytes too: raw body, before any JSON parser
app.post('/api/webhooks/shopify', express.raw({ type: 'application/json', limit: '5mb' }), shopifyWebhook);

// Postmark inbound emails can be up to ~35 MB with attachments; parsed here so the global limit below stays small
app.use('/api/inbound/email', express.json({ limit: '45mb' }));
// Open endpoints (sign-in, sign-up, reset, codes) take small JSON bodies: refuse a big one before it is read
app.use('/api/auth', express.json({ limit: '100kb' }));
// Large enough for a few base64-encoded photos (issue evidence, QC photos)
app.use(express.json({ limit: '30mb' }));
app.use(express.urlencoded({ extended: true, limit: '30mb' }));

// PayFast (Pakistan): its server-to-server notification and the customer's return. Fields arrive as a query string or a form (parsed above).
app.all('/api/webhooks/payfast', payfastIpn);
app.all('/api/payfast/return', payfastReturn);

// Root welcome endpoint
app.get('/', (req, res) => {
  res.json({
    message: 'Welcome to Stitching as a Service API',
    version: '1.0.0',
    documentation: '/api/health',
  });
});

// API Routes
app.use('/api', apiRouter);

// 404 & Global Error Handlers
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
