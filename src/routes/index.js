import { timingSafeEqual } from 'node:crypto';
import express, { Router } from 'express';
import authRoutes from './auth.routes.js';
import adminRoutes from './admin.routes.js';
import partnerRoutes from './partner.routes.js';
import clientRoutes from './client.routes.js';
import notificationRoutes from './notification.routes.js';
import { authenticate, requireRole } from '../middlewares/auth.middleware.js';
import { adminModuleGate, partnerPortalGateForAdmins } from '../middlewares/admin-modules.middleware.js';
import { geoLimiter, uploadPathLimiter, userLimiter } from '../middlewares/rate-limit.middleware.js';
import { getReviewByToken, postReviewByToken } from '../controllers/review.controller.js';
import { getPublicConfig } from '../controllers/auth.controller.js';
import { getGeo } from '../controllers/geo.controller.js';
import { getRedisStatus } from '../config/redis.js';
import { pushEnabled } from '../services/push.service.js';
import { inboundEmailWebhook } from '../controllers/order-import.controller.js';
import { courierTrackingWebhook } from '../controllers/courier-webhook.controller.js';
import { getAtelierAddress, shopifyInstall, shopifyInstallCallback, shopifyLanding } from '../controllers/shopify.controller.js';
import { APP_ASSETS_DIR, getAppState, listAppOrders, markSetupStep, requireShopifySession, runSetupStep, saveAppSettings, serveApp } from '../controllers/shopify-app.controller.js';

const apiRouter = Router();

// Open to anyone (the deploy script and uptime monitors call it): it says only that the server is up. The details (cache, push) are for
// the server's owner: ask with the INBOUND/COURIER-style secret header, or read the server logs.
apiRouter.get('/health', (req, res) => {
  const body = { status: 'ok', timestamp: new Date().toISOString() };
  const given = req.get('x-health-secret');
  const secret = process.env.HEALTH_SECRET || '';
  if (secret && given && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret))) {
    body.uptime = process.uptime();
    body.services = { redis: getRedisStatus(), push: { enabled: pushEnabled() } };
  }
  res.status(200).json(body);
});

apiRouter.get('/config', getPublicConfig);
// Address lists (countries, states, cities): cached here so phones never hit the free third-party API directly
apiRouter.get('/geo/*path', geoLimiter, getGeo);

// Customer review: the link in the review email (a signed token names the invitation; no sign-in needed)
apiRouter.get('/reviews/invite/:token', getReviewByToken);
apiRouter.post('/reviews/invite/:token', postReviewByToken);

// Inbound-mail provider webhook (forwarded brand emails) — authenticated by a shared secret, not a user token
apiRouter.post('/inbound/email', inboundEmailWebhook);
// Courier tracking events of return parcels: authenticated by a shared secret
apiRouter.post('/webhooks/courier', courierTrackingWebhook);

// Shopify: a brand installs the app here; the product-page block reads the atelier address
apiRouter.get('/shopify', shopifyLanding);
apiRouter.get('/shopify/auth', shopifyInstall);
apiRouter.get('/shopify/auth/callback', shopifyInstallCallback);
apiRouter.get('/shopify/atelier', getAtelierAddress);
// Shopify: the Stitch&Ship page inside the brand's Shopify admin (the page, its files, and the calls it makes with Shopify's session token)
apiRouter.use('/shopify/app/assets', express.static(APP_ASSETS_DIR, { index: false, maxAge: '5m' }));
apiRouter.get(['/shopify/app', '/shopify/app/settings', '/shopify/app/orders', '/shopify/app/updates', '/shopify/app/help'], serveApp);
apiRouter.get('/shopify/embedded/state', requireShopifySession, getAppState);
apiRouter.put('/shopify/embedded/settings', requireShopifySession, saveAppSettings);
apiRouter.post('/shopify/embedded/setup/:step', requireShopifySession, runSetupStep);
apiRouter.put('/shopify/embedded/setup/:step/done', requireShopifySession, markSetupStep);
apiRouter.get('/shopify/embedded/orders', requireShopifySession, listAppOrders);

apiRouter.use('/auth', authRoutes);
apiRouter.use('/notifications', authenticate, userLimiter, notificationRoutes);
// Pending staff sign-ups keep role 'customer' until approved, but must not use the customer app
const notPendingStaff = (req, res, next) =>
  req.profile?.requested_role
    ? res.status(403).json({ success: false, statusCode: 403, message: 'This is a staff account awaiting approval. Use the admin / partner portal.' })
    : next();
apiRouter.use('/client', authenticate, userLimiter, uploadPathLimiter, requireRole('customer'), notPendingStaff, clientRoutes);
// Staff areas: the partner (or the admin) must be active and a temporary password must have been replaced
const staffGate = (req, res, next) => {
  if (req.profile?.must_change_password) {
    return res.status(403).json({ success: false, statusCode: 403, code: 'PASSWORD_CHANGE_REQUIRED', message: 'Choose your own password before you continue.' });
  }
  if (req.userRole === 'partner_staff' && (!req.access?.partner || req.access.partner.status !== 'active')) {
    return res.status(403).json({ success: false, statusCode: 403, message: 'Your partner account is switched off. Contact the platform admin.' });
  }
  next();
};
apiRouter.use('/partner', authenticate, userLimiter, uploadPathLimiter, requireRole('partner_staff', 'admin'), staffGate, partnerPortalGateForAdmins, partnerRoutes);
apiRouter.use('/admin', authenticate, userLimiter, uploadPathLimiter, requireRole('admin'), staffGate, adminModuleGate, adminRoutes);

export default apiRouter;
