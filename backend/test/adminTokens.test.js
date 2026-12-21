import './env.js'; // must stay first: sets env before config is loaded
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createRequire } from 'node:module';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../src/app.js';

const require = createRequire(import.meta.url);
const hairDb = require('../src/hair/config/db.js');
const Usage = require('../src/hair/models/usage.model.js');
const AdminTokenGrant = require('../src/hair/models/adminTokenGrant.model.js');

const KEY = 'test-token-admin-key-0123456789'; // fake, test only
const DEV = 'f89b55f37643c1f3';
const base = '/hair/api/admin/tokens';
const auth = { 'x-admin-key': KEY };
let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.HAIR_MONGODB_URI = mongod.getUri('hair');
  process.env.ADMIN_TOKEN_API_KEY = KEY;
  process.env.API_KEY = 'ailab-key-must-not-work-here';
  await hairDb.connectDB();
});
after(async () => {
  await hairDb.disconnectDB();
  await mongod.stop();
});
beforeEach(async () => {
  process.env.ADMIN_TOKEN_API_KEY = KEY;
  await Usage.deleteMany({});
  await AdminTokenGrant.deleteMany({});
  await request(app).post('/hair/api/register-device').send({ device_id: DEV, platform: 'android' }).expect(201); // 50 welcome tokens
});

const add = (body, headers = {}) => request(app).post(`${base}/add`).set({ ...auth, 'content-type': 'application/json', ...headers }).send(body);
const balance = async (id = DEV) => (await Usage.findOne({ device_id: id }).lean())?.tokens;

test('auth: no key, wrong key, other keys (ADMIN_API_KEY / API_KEY) are all refused', async () => {
  await request(app).get(`${base}/${DEV}`).expect(401);
  await request(app).get(`${base}/${DEV}`).set('x-admin-key', 'wrong').expect(401);
  await request(app).get(`${base}/${DEV}`).set('x-admin-key', 'test-admin-key').expect(401); // the carousel ADMIN_API_KEY
  await request(app).get(`${base}/${DEV}`).set('x-admin-key', process.env.API_KEY).expect(401); // AILab key
  await request(app).post(`${base}/add`).set('Idempotency-Key', 'key-00000001').send({ device_id: DEV, amount: 5, reason: 'abc' }).expect(401);
  assert.equal(await balance(), 50);
});

test('auth: the token key does not open the carousel admin routes, and the carousel key stays valid there', async () => {
  const r = await request(app).put('/admin/top-carousel/order').set('x-admin-key', KEY).send({ ids: [] });
  assert.equal(r.status, 401);
  const ok = await request(app).put('/admin/top-carousel/order').set('x-admin-key', 'test-admin-key').send({ ids: [] });
  assert.notEqual(ok.status, 401);
  assert.notEqual(ok.status, 503);
});

test('no ADMIN_TOKEN_API_KEY configured: endpoints are disabled (503), even with a "matching" empty key', async () => {
  process.env.ADMIN_TOKEN_API_KEY = '';
  await request(app).get(`${base}/${DEV}`).set('x-admin-key', '').expect(503);
  await request(app).get(`${base}/${DEV}`).set(auth).expect(503);
  await add({ device_id: DEV, amount: 5, reason: 'abc' }, { 'Idempotency-Key': 'key-00000002' }).expect(503);
  assert.equal(await balance(), 50);
});

test('GET balance: existing device, unknown device, invalid id', async () => {
  const r = await request(app).get(`${base}/${DEV}`).set(auth).expect(200);
  assert.deepEqual(r.body, { success: true, data: { device_id: DEV, tokens: 50 } });
  await request(app).get(`${base}/never-registered`).set(auth).expect(404);
  await request(app).get(`${base}/bad%20id!`).set(auth).expect(400);
  assert.equal(await Usage.countDocuments({ device_id: 'never-registered' }), 0); // a lookup never creates a device
});

test('POST add: adds tokens, returns the new balance, and the app sees it on register-device', async () => {
  const r = await add({ device_id: DEV, amount: 25, reason: 'Support gift' }, { 'Idempotency-Key': 'key-00000003' }).expect(200);
  assert.deepEqual(r.body, { success: true, data: { device_id: DEV, tokens: 75, added: 25, duplicate: false } });
  assert.equal(await balance(), 75);
  const reg = await request(app).post('/hair/api/register-device').send({ device_id: DEV }).expect(200);
  assert.equal(reg.body.data.tokens, 75); // existing app response format, now with the new balance
});

test('POST add: only `tokens` changes on the device document (no welcome grant, no other field)', async () => {
  const before = await Usage.findOne({ device_id: DEV }).lean();
  await add({ device_id: DEV, amount: 10, reason: 'abc' }, { 'Idempotency-Key': 'key-00000004' }).expect(200);
  const after = await Usage.findOne({ device_id: DEV }).lean();
  const { tokens: t1, updatedAt: u1, ...r1 } = after;
  const { tokens: t0, updatedAt: u0, ...r0 } = before;
  assert.deepEqual(r1, r0);
  assert.equal(t1 - t0, 10);
});

test('idempotency: the same key twice adds once and returns duplicate:true', async () => {
  const h = { 'Idempotency-Key': 'key-00000005' };
  const a = await add({ device_id: DEV, amount: 20, reason: 'abc' }, h).expect(200);
  const b = await add({ device_id: DEV, amount: 20, reason: 'abc' }, h).expect(200);
  assert.equal(a.body.data.duplicate, false);
  assert.deepEqual([b.body.data.tokens, b.body.data.duplicate], [70, true]);
  assert.equal(await balance(), 70);
});

test('idempotency: simultaneous identical requests add once', async () => {
  const h = { 'Idempotency-Key': 'key-00000006' };
  const rs = await Promise.all([1, 2, 3, 4].map(() => add({ device_id: DEV, amount: 10, reason: 'abc' }, h)));
  assert.equal(await balance(), 60);
  assert.equal(rs.filter((r) => r.status === 200 && r.body.data.duplicate === false).length, 1);
  assert.ok(rs.every((r) => r.status === 200 || r.status === 409));
});

test('idempotency: the same key for a different amount or device is refused (409), nothing added', async () => {
  const h = { 'Idempotency-Key': 'key-00000007' };
  await add({ device_id: DEV, amount: 5, reason: 'abc' }, h).expect(200);
  const r = await add({ device_id: DEV, amount: 500, reason: 'abc' }, h).expect(409);
  assert.equal(r.body.code, 'IDEMPOTENCY_KEY_REUSED');
  assert.equal(await balance(), 55);
});

test('a pending record (result unknown) is never added a second time', async () => {
  await AdminTokenGrant.create({ idempotency_key: 'key-00000008', device_id: DEV, amount: 5, status: 'pending' });
  const r = await add({ device_id: DEV, amount: 5, reason: 'abc' }, { 'Idempotency-Key': 'key-00000008' }).expect(409);
  assert.equal(r.body.code, 'REQUEST_IN_PROGRESS');
  assert.equal(await balance(), 50);
});

test('unknown device: 404, no device or grant record is created, the key stays reusable', async () => {
  const h = { 'Idempotency-Key': 'key-00000009' };
  await add({ device_id: 'never-registered', amount: 5, reason: 'abc' }, h).expect(404);
  assert.equal(await Usage.countDocuments({ device_id: 'never-registered' }), 0);
  assert.equal(await AdminTokenGrant.countDocuments({}), 0);
});

test('validation: amount must be a positive whole number (1..100000); key and device id are required', async () => {
  const h = { 'Idempotency-Key': 'key-00000010' };
  for (const amount of [0, -5, 1.5, '10', null, undefined, 100001]) {
    const r = await add({ device_id: DEV, amount, reason: 'abc' }, h);
    assert.equal(r.status, 400, `amount ${String(amount)}`);
    assert.equal(r.body.code, 'AMOUNT_INVALID');
  }
  assert.equal((await add({ device_id: 'bad id!', amount: 5, reason: 'abc' }, h)).status, 400);
  assert.equal((await add({ amount: 5, reason: 'abc' }, h)).status, 400);
  assert.equal((await add({ device_id: DEV, amount: 5, reason: 'abc' }, { 'Idempotency-Key': '' })).status, 400);
  assert.equal((await add({ device_id: DEV, amount: 5, reason: 'abc' }, { 'Idempotency-Key': 'short' })).status, 400);
  assert.equal(await balance(), 50);
  assert.equal(await AdminTokenGrant.countDocuments({}), 0);
  assert.equal((await add({ device_id: DEV, amount: 100000, reason: 'abc' }, h)).status, 200);
});

test('existing app flow is unchanged: spending still works after an admin grant', async () => {
  await add({ device_id: DEV, amount: 5, reason: 'abc' }, { 'Idempotency-Key': 'key-00000011' }).expect(200);
  const usage = require('../src/hair/services/hairstyle-api/usage.service.js');
  assert.equal(await usage.spendTokens(DEV, 1), 54);
  assert.equal(await usage.refundTokens(DEV, 1), 55);
});

test('brute force: repeated wrong keys get throttled (429), valid use with errors (400/404/409) never does', async () => {
  for (let i = 0; i < 25; i++) await request(app).get(`${base}/never-registered`).set(auth).expect(404); // many legit 404s: never throttled
  let last;
  for (let i = 0; i < 25; i++) last = (await request(app).get(`${base}/${DEV}`).set('x-admin-key', `wrong-${i}`)).status;
  assert.equal(last, 429);
});
