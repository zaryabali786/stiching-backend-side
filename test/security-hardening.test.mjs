/** Password rules, sign-in lockout, email-send caps and the CORS whitelist. Redis is faked off so the in-memory counters are used. */
import { test, mock, before } from 'node:test';
import assert from 'node:assert/strict';

let pw;
let rl;
let sec;

before(async () => {
  mock.module('../src/config/redis.js', { namedExports: { isCacheAvailable: () => false, redisClient: null } });
  process.env.CORS_ORIGINS = 'https://app.example.test';
  pw = await import('../src/utils/password.js');
  rl = await import('../src/middlewares/rate-limit.middleware.js');
  sec = await import('../src/middlewares/security.middleware.js');
});

test('passwords: at least 10 characters, not common, not one repeated character, not the email name', () => {
  assert.ok(pw.passwordProblem('short1'));
  assert.ok(pw.passwordProblem('aaaaaaaaaaaa'));
  assert.ok(pw.passwordProblem('Password123'.toLowerCase()));
  assert.ok(pw.passwordProblem('zainbossali99', { email: 'zainbossali@gmail.com' }));
  assert.ok(pw.passwordProblem('x'.repeat(200)));
  assert.equal(pw.passwordProblem('blue-River-4472'), null);
  assert.throws(() => pw.assertPasswordOk('short'), /at least 10/);
});

test('sign-in lockout: 5 wrong passwords for one email from one address block it; a success clears the count', async () => {
  const email = 'lock@example.test';
  for (let i = 0; i < 4; i += 1) {
    await rl.assertSignInAllowed(email, '1.1.1.1');
    await rl.recordSignInFailure(email, '1.1.1.1');
  }
  await rl.assertSignInAllowed(email, '1.1.1.1'); // 4 failures: still allowed
  await rl.recordSignInFailure(email, '1.1.1.1'); // 5th
  await assert.rejects(() => rl.assertSignInAllowed(email, '1.1.1.1'), /Too many/);
  await rl.assertSignInAllowed(email, '2.2.2.2'); // another address is not blocked by the per-address counter
  await rl.recordSignInSuccess('ok@example.test', '3.3.3.3');
  await rl.assertSignInAllowed('ok@example.test', '3.3.3.3');
});

test('sign-in lockout is not bypassed by changing the e-mail case', async () => {
  for (let i = 0; i < 5; i += 1) await rl.recordSignInFailure('Case@Example.test', '4.4.4.4');
  await assert.rejects(() => rl.assertSignInAllowed('case@example.test', '4.4.4.4'), /Too many/);
});

test('e-mail sending is capped per address', async () => {
  const r = [];
  for (let i = 0; i < 5; i += 1) r.push(await rl.allowEmailSend('reset', 'cap@example.test', 3));
  assert.deepEqual(r, [true, true, true, false, false]);
});

test('CORS: the web origin and the phone-app origins are allowed, any other site is not', async () => {
  const check = (origin) => new Promise((resolve) => sec.corsOptionsDelegate({ headers: { origin }, path: '/api/client/orders' }, (_e, o) => resolve(o)));
  for (const origin of ['https://app.example.test', 'capacitor://localhost', 'https://localhost']) assert.equal((await check(origin)).origin, origin);
  assert.equal((await check('https://evil.example')).origin, false);
});

test('uploads: the bytes must match the declared type; scripts hiding as images are refused', async () => {
  mock.module('../src/config/supabase.js', { namedExports: { supabaseAdmin: { storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: 'https://x/y' } }) }) } }, supabase: {} } });
  const st = await import('../src/services/storage.service.js');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20)]);
  const html = Buffer.from('<html><script>alert(1)</script></html>');
  assert.equal(st.sniffMime(png), 'image/png');
  assert.equal(st.sniffMime(Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(10)])), 'application/pdf');
  assert.equal(st.sniffMime(html), null);
  const url = (mime, b) => ({ dataUrl: `data:${mime};base64,${b.toString('base64')}` });
  await st.uploadDataUrls('t', [url('image/png', png)]);
  await assert.rejects(() => st.uploadDataUrls('t', [url('image/png', html)]), /not what it claims/);
  await assert.rejects(() => st.uploadDocumentBuffer('t', html, 'application/pdf'), /not what it claims/);
  await assert.rejects(() => st.uploadIconImage('t', url('image/webp', png)), /not what it claims/);
  await assert.rejects(() => st.uploadIconImage('t', url('image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'))), /not allowed/);
  await st.uploadIconImage('t', url('image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>')));
});
