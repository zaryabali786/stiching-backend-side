/**
 * Admin orders list: from / to (YYYY-MM-DD, Pakistan time) keep only the orders created in those days, the end day included.
 * A missing, broken or backwards range is ignored (all orders come back) instead of failing the list.
 */
import { test, mock, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDb } from './fake-supabase.mjs';

let db;
let admin;
const dbProxy = new Proxy({}, { get: (_, key) => db[key] });

before(async () => {
  mock.module('../src/config/redis.js', { namedExports: { isCacheAvailable: () => false, redisClient: null } });
  mock.module('../src/config/supabase.js', { namedExports: { supabaseAdmin: dbProxy, supabase: dbProxy } });
  admin = await import('../src/controllers/admin.controller.js');
});

beforeEach(() => {
  const o = (ref, created_at) => ({ id: ref, reference: ref, status: 'submitted', brand: 'x', created_at, partner_id: null, units: [{ count: 1 }] });
  db = createFakeDb({
    orders: [o('SA-1', '2026-12-01T10:00:00+05:00'), o('SA-2', '2026-12-10T00:00:00+05:00'), o('SA-3', '2026-12-10T23:30:00+05:00'), o('SA-4', '2026-12-20T09:00:00+05:00')],
    order_units: [], partners: [],
  });
});

const list = (query) =>
  new Promise((resolve, reject) => {
    const res = { status() { return this; }, json(b) { resolve(b); return this; } };
    admin.getAdminOrders({ query: { limit: '50', ...query }, access: { isFull: true } }, res, reject);
  });

test('a day range keeps only those days, end day included', async () => {
  const body = await list({ from: '2026-12-10', to: '2026-12-10' });
  assert.deepEqual(body.data.map((r) => r.reference).sort(), ['SA-2', 'SA-3']);
});

test('a wider range and the filter counts follow the dates', async () => {
  const body = await list({ from: '2026-12-01', to: '2026-12-10' });
  assert.deepEqual(body.data.map((r) => r.reference).sort(), ['SA-1', 'SA-2', 'SA-3']);
  assert.equal(body.meta.counts.all, 3);
});

test('a missing, broken or backwards range is ignored', async () => {
  for (const q of [{}, { from: '2026-12-10' }, { from: 'x', to: 'y' }, { from: '2026-12-20', to: '2026-12-01' }]) {
    assert.equal((await list(q)).data.length, 4, JSON.stringify(q));
  }
});
