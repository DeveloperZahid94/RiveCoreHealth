#!/usr/bin/env node
/**
 * Looks at a live installation from outside. Only reads: signs nobody in, creates nothing.
 *   node tools/deploy/check.mjs [https://address]
 */
import { createHash } from 'node:crypto';

const site = (process.argv[2] ?? 'https://rivecorehealth.onrender.com').replace(/\/$/, '');
let bad = 0;
const ok = (fine, label, extra = '') => { if (!fine) bad++; console.log(`${fine ? 'ok  ' : 'BAD '} ${label}${fine ? '' : `  (${extra})`}`); };
const get = (path, o = {}) => fetch(site + path, { signal: AbortSignal.timeout(120_000), redirect: 'manual', ...o }).catch((e) => new Response(null, { status: 599, statusText: e.message }));

console.log(`Waking ${site} (up to a minute on the free plan)`);
let r = await get('/api/v1/ready');
ok(r.status === 200, 'the API is up and reaches the database', `status ${r.status} ${r.statusText}`);
const build = r.headers.get('x-build-number') ?? [...r.headers].find(([k]) => /build/.test(k))?.[1];
r = await get('/');
const html = await r.text();
ok(r.status === 200 && html.includes('<rc-root>'), 'the web app opens', `status ${r.status}`);
ok(!!build && html.includes(`content="${build}"`), 'web app and API are the same release', `API ${build}`);
const policy = r.headers.get('content-security-policy') ?? '';
ok(policy.includes("script-src 'self'") && policy.includes("media-src 'self'") && r.headers.get('x-frame-options') === 'DENY' && !!r.headers.get('strict-transport-security'), 'security headers are sent');
ok((await get('/platform/clinics')).status === 200, 'deep links open');
ok((await get('/api/v1/platform/tenants')).status === 401, 'the console asks for a sign-in');
r = await get('/api/v1/auth/staff/refresh', { method: 'POST', headers: { origin: 'https://evil.example' } });
ok(r.status === 403, 'other websites are refused', `status ${r.status}`);

// Limits count for each visitor. An address that somebody only claims to have must not change whose count it is.
const seen = async (headers) => (/pk=:([^:]+):/.exec((await get('/api/v1/public/clinics/none', { headers })).headers.get('ratelimit-policy') ?? '') ?? [])[1];
const [plain, fake] = [await seen({}), await seen({ 'x-forwarded-for': '203.0.113.9' })];
ok(!!plain && plain === fake, 'the address of a visitor cannot be faked', 'see TRUST_PROXY and the real address in nginx.conf.template');
// The limiter names each visitor by a hash of the address it saw.
const mine = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(10_000) }).then((x) => x.text()).catch(() => null);
if (plain && mine && Buffer.from(plain, 'base64').toString() !== createHash('sha256').update(mine.trim()).digest('hex').slice(0, 12)) {
  console.log('note Visitors may share one limit: the server does not see their own address (or you use IPv6). Look at X-Forwarded-For before many clinics use it.');
}
console.log(bad ? `\n${bad} check(s) failed.` : '\nAll checks passed.');
process.exitCode = bad ? 1 : 0;
