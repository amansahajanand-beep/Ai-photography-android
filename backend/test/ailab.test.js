import './env.js'; // must stay first: sets env before config is loaded
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { createRequire } from 'node:module';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../src/app.js';

const hairDb = createRequire(import.meta.url)('../src/hair/config/db.js');
let mongod;

// Tiny valid-looking files (the backend sniffs the real file signature).
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const GIF = Buffer.from('GIF89a' + 'x'.repeat(32));

let mock;
const calls = [];
let pollsLeft = 0;

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.HAIR_MONGODB_URI = mongod.getUri('hair');
  await hairDb.connectDB();
  process.env.AILAB_POLL_MS = '5';
  mock = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('latin1');
      calls.push({ method: req.method, url: req.url, key: req.headers['ailabapi-api-key'], type: req.headers['content-type'], body });
      const json = (status, o) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (req.url.startsWith('/api/portrait/effects/smart-skin')) {
        if (body.includes('fail-upstream')) return json(404, { error_msg: 'The application does not exist.', error_detail: { code: 'ERROR_APPLICATIONS_NOT_EXISTS' } });
        return json(200, { error_code: 0, data: { image_url: 'https://result/skin.jpg' } });
      }
      if (req.url.startsWith('/api/portrait/effects/portrait-animation')) return json(200, { error_code: 0, data: { image_url: 'https://result/anim.jpg' } });
      if (req.url.startsWith('/api/image/effects/ai-photography')) return json(200, { error_code: 0, task_type: 'async', task_id: 't1' });
      if (req.url.startsWith('/api/common/query-async-task-result')) {
        if (pollsLeft-- > 0) return json(200, { task_status: 1 });
        return json(200, { task_status: 2, data: { image_url: 'https://result/photo.jpg' } });
      }
      json(404, {});
    });
  });
  await new Promise((r) => mock.listen(0, r));
  process.env.AILAB_BASE_URL = `http://127.0.0.1:${mock.address().port}`;
});
after(async () => {
  mock.close();
  await hairDb.disconnectDB();
  await mongod.stop();
});

const post = (path) => request(app).post(`/hair/api/${path}`).field('device_id', 'ailab-test');
const noTokens = ({ tokens, ...rest }) => rest; // responses carry the remaining token balance

test('smart-skin: sync call, multipart boundary and API key sent, response mapped', async () => {
  calls.length = 0;
  const r = await post('smart-skin').field('retouch_degree', '0.8').attach('image', PNG, 'face.png').expect(200);
  assert.deepEqual(noTokens(r.body), { success: true, image: 'https://result/skin.jpg' });
  assert.match(calls[0].type, /^multipart\/form-data; boundary=/);
  assert.ok(calls[0].key);
  assert.match(calls[0].body, /name="retouch_degree"\r\n\r\n0\.8/);
});

test('smart-skin: validation, format and upstream errors', async () => {
  await post('smart-skin').field('retouch_degree', '2').attach('image', PNG, 'f.png').expect(400);
  await post('smart-skin').field('retouch_degree', 'abc').attach('image', PNG, 'f.png').expect(400);
  await post('smart-skin').expect(400); // no image
  const gif = await post('smart-skin').attach('image', GIF, 'x.gif').expect(415);
  assert.equal(gif.body.success, false);
  const big = await post('smart-skin').attach('image', Buffer.alloc(7 * 1024 * 1024, 1), 'big.png').expect(413);
  assert.match(big.body.error, /max 6 MB/);
  // upstream failure is a 502 with the provider message, never the API key
  const up = await post('smart-skin').field('retouch_degree', '1').attach('image', Buffer.concat([PNG, Buffer.from('fail-upstream')]), 'f.png').expect(502);
  assert.equal(up.body.code, 'ERROR_APPLICATIONS_NOT_EXISTS');
  assert.ok(!JSON.stringify(up.body).includes(process.env.API_KEY || '\u0000'));
});

test('portrait-animation: needs a valid type, sends task_type=sync', async () => {
  await post('portrait-animation').attach('image', PNG, 'f.png').expect(400);
  await post('portrait-animation').field('type', 'nope').attach('image', PNG, 'f.png').expect(400);
  calls.length = 0;
  const r = await post('portrait-animation').field('type', 'jpcartoon').attach('image', PNG, 'f.png').expect(200);
  assert.deepEqual(noTokens(r.body), { success: true, image: 'https://result/anim.jpg' });
  assert.match(calls[0].body, /name="task_type"\r\n\r\nsync/);
  assert.match(calls[0].body, /name="type"\r\n\r\njpcartoon/);
});

test('ai-photography: async, polls until the task completes', async () => {
  await post('ai-photography').field('style_title', 'x').attach('image', PNG, 'f.png').expect(400); // no style_desc
  await post('ai-photography').field('style_title', 'x').field('style_desc', 'y').field('image_size', '7:7').attach('image', PNG, 'f.png').expect(400);
  pollsLeft = 2;
  calls.length = 0;
  const r = await post('ai-photography').field('style_title', 'Retro').field('style_desc', 'A retro portrait').attach('image', PNG, 'f.png').expect(200);
  assert.deepEqual(noTokens(r.body), { success: true, image: 'https://result/photo.jpg', task_id: 't1' });
  assert.equal(calls.filter((c) => c.url.startsWith('/api/common/query-async-task-result')).length, 3);
  assert.match(calls[0].body, /name="image_size"\r\n\r\nauto/);
});

test('tokens: 1 per generation, refunded on failure, 402 when empty', async () => {
  const dev = 'token-dev';
  const gen = (id = dev) => request(app).post('/hair/api/smart-skin').field('device_id', id).field('retouch_degree', '1');
  const ok = await gen().attach('image', PNG, 'f.png').expect(200);
  assert.equal(ok.body.tokens, 49);
  const bad = await gen().attach('image', Buffer.concat([PNG, Buffer.from('fail-upstream')]), 'f.png').expect(502);
  assert.equal(bad.body.tokens, 49); // charged then refunded
  const bal = await request(app).post('/hair/api/register-device').send({ device_id: dev }).expect(200);
  assert.equal(bal.body.data.tokens, 49);
  await request(app).post('/hair/api/smart-skin').field('retouch_degree', '1').attach('image', PNG, 'f.png').expect(400); // no device_id
  const Usage = createRequire(import.meta.url)('../src/hair/models/usage.model.js');
  await Usage.updateOne({ device_id: dev }, { $set: { tokens: 0 } });
  const callsBefore = calls.length;
  const empty = await gen().attach('image', PNG, 'f.png').expect(402);
  assert.equal(empty.body.code, 'INSUFFICIENT_TOKENS');
  assert.equal(calls.length, callsBefore); // no call reached the AI provider
});
