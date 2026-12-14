// Admin catalog relay: /api/* answered from a fake admin panel (/api/v1), with the MongoDB catalog as fallback.
import './env.js'; // must stay first: sets env before config is loaded
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RedisMock from 'ioredis-mock';
import { connectDb, mongoose } from '../src/db.js';
import * as cache from '../src/cache.js';
import app from '../src/app.js';
import config, { catalogApiUrl } from '../src/config.js';
import { clearCatalogCache } from '../src/catalogSource.js';
import { seed, collectFiles } from '../scripts/seed.js';

const hairDb = createRequire(import.meta.url)('../src/hair/config/db.js');
const KEY = 'test-catalog-key-0123456789';
const S = 'https://abc123.supabase.co/storage/v1/object/public/media/';

// ---- fake admin panel -------------------------------------------------------------------------------------------
let admin; // { mode, calls, routes }
const CATS = {
  data: [
    { id: 'ai_photography', name: 'AI Photography', imageCount: 2, children: [{ id: 'wedding', name: 'Wedding', imageCount: 2, subTitle: 'New from admin' }] },
    { id: 'ai_beard_styling', name: 'AI Beard Styling', gender: 'male', imageCount: 1 },
  ],
};
const IMG = (id) => ({ id, name: id, category: 'wedding', preview_url: `${S}w/${id}.jpg`, num_inputs: 1, min_people: 1, aspect_ratio: '9:16', cost_coins: 15, gender: 'all', style_title_prompt: 'p' });
const list = (data, page, limit, total) => {
  const totalPages = Math.max(Math.ceil(total / limit), 1);
  const hasNextPage = page < totalPages;
  return {
    data,
    pagination: { currentPage: page, limit, totalCount: total, totalPages, hasNextPage, hasPrevPage: page > 1, nextPage: hasNextPage ? page + 1 : null, prevPage: page > 1 ? page - 1 : null },
    nextCursor: hasNextPage ? Buffer.from(String(page * limit)).toString('base64url') : null,
    hasNextPage,
  };
};
const routes = {
  '/api/v1/categories': () => [200, CATS],
  '/api/v1/categories/wedding': () => [200, { data: CATS.data[0].children[0] }],
  '/api/v1/categories/wedding/items': (q) => [200, list([IMG('w1')], Number(q.get('page') || 1), Number(q.get('limit') || 20), 2)],
  '/api/v1/images': (q) => [200, list([IMG('w2')], Number(q.get('page') || 1), Number(q.get('limit') || 20), 2)],
  '/api/v1/images/w1': () => [200, { data: IMG('w1') }],
  '/api/v1/categories/gone': () => [404, { error: { code: 'CATEGORY_NOT_FOUND', message: 'Category not found' } }],
  '/api/v1/categories/ai_beard_styling/items': () => [200, list([{ ...IMG('beard_goatee'), category: 'ai_beard_styling', name: 'Goatee', value: 'Goatee', before_image: `${S}b/common.jpg` }], 1, 50, 1)],
};
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  admin.calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), key: req.headers['x-api-key'], platform: req.headers['x-platform'] });
  const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (admin.mode === 'html') return send(200, '<html>502 Bad Gateway</html>', 'text/html');
  if (admin.mode === 'slow') return setTimeout(() => send(200, CATS), 1500);
  if (req.headers['x-api-key'] !== KEY || admin.mode === '401') return send(401, { error: { code: 'UNAUTHORIZED', message: 'Invalid API key' } });
  if (admin.mode === '500') return send(500, { error: { code: 'INTERNAL' } });
  const h = routes[u.pathname];
  if (!h) return send(404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
  const [s, b] = h(u.searchParams);
  send(s, b);
});

let mongod;
let mongoCategories; // /api/categories as served from MongoDB, for the fallback checks
const errors = [];
const realError = console.error;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDb(mongod.getUri('t'));
  process.env.HAIR_MONGODB_URI = mongod.getUri('hair');
  await hairDb.connectDB();
  cache.init(new RedisMock());
  await seed(collectFiles([path.resolve(import.meta.dirname, '../../New Json')]));
  mongoCategories = (await request(app).get('/api/categories').expect(200)).body; // catalog source still off here
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  // Same names as the production .env: base address without /api/v1, key in CATALOG_API_KEY
  config.catalogSourceUrl = catalogApiUrl(base);
  config.catalogSourceKey = KEY;
  config.catalogTimeoutMs = 500;
  console.error = (...a) => errors.push(a.join(' '));
});
after(async () => {
  console.error = realError;
  server.close();
  await cache.close();
  await hairDb.disconnectDB();
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(() => {
  admin = { mode: 'ok', calls: [] };
  clearCatalogCache();
});

const noKeyIn = (r) => {
  assert.equal(JSON.stringify(r.body).includes(KEY), false);
  assert.equal(JSON.stringify(r.headers).includes(KEY), false);
};

test('config: CATALOG_BASE_URL may be the admin base address or its /api/v1', () => {
  assert.equal(catalogApiUrl('https://admin.test'), 'https://admin.test/api/v1');
  assert.equal(catalogApiUrl('https://admin.test/'), 'https://admin.test/api/v1');
  assert.equal(catalogApiUrl('https://admin.test/api/v1/'), 'https://admin.test/api/v1');
  assert.equal(catalogApiUrl(''), '');
  assert.equal(catalogApiUrl(undefined), '');
});

test('GET /api/categories: admin body unchanged, key + platform sent, key never returned', async () => {
  const r = await request(app).get('/api/categories').set('x-platform', 'android').expect(200);
  assert.deepEqual(r.body, CATS);
  assert.equal(r.headers['cache-control'], 'public, max-age=30');
  assert.deepEqual(admin.calls, [{ path: '/api/v1/categories', query: {}, key: KEY, platform: 'android' }]);
  noKeyIn(r);
});

test('category detail, items, images list and image detail are relayed with only the supported params', async () => {
  assert.deepEqual((await request(app).get('/api/categories/wedding').expect(200)).body, { data: CATS.data[0].children[0] });
  const items = await request(app).get('/api/categories/wedding/items').query({ page: 2, limit: 1, junk: 'x' }).expect(200);
  assert.deepEqual(Object.keys(items.body), ['data', 'pagination', 'nextCursor', 'hasNextPage']); // same keys as the MongoDB list
  assert.equal(items.body.pagination.currentPage, 2);
  const imgs = await request(app).get('/api/images').query({ category: 'wedding', limit: 1, platform: 'ios' }).expect(200);
  assert.deepEqual(imgs.body.data, [IMG('w2')]);
  const one = await request(app).get('/api/images/w1').expect(200);
  assert.deepEqual(one.body, { data: IMG('w1') });
  assert.equal(one.headers['cache-control'], 'public, max-age=300');
  assert.deepEqual(admin.calls.map((c) => [c.path, c.query, c.platform]), [
    ['/api/v1/categories/wedding', {}, undefined],
    ['/api/v1/categories/wedding/items', { page: '2', limit: '1' }, undefined],
    ['/api/v1/images', { category: 'wedding', page: '1', limit: '1' }, 'ios'],
    ['/api/v1/images/w1', {}, undefined],
  ]);
});

test('admin 404 (deleted / unpublished) is passed on, not replaced by MongoDB data', async () => {
  const r = await request(app).get('/api/categories/gone').expect(404);
  assert.deepEqual(r.body, { error: { code: 'CATEGORY_NOT_FOUND', message: 'Category not found' } });
  assert.equal(r.headers['cache-control'], 'no-store');
});

test('invalid requests are rejected locally with the usual errors (admin not called)', async () => {
  assert.equal((await request(app).get('/api/images').query({ category: 'bad slug!' }).expect(400)).body.error.code, 'VALIDATION_ERROR');
  assert.equal((await request(app).get('/api/images/bad%20id').expect(400)).body.error.code, 'INVALID_ID');
  assert.equal((await request(app).get('/api/images').query({ cursor: 'Zm9v' }).expect(400)).body.error.code, 'INVALID_CURSOR');
  assert.equal(admin.calls.length, 0);
});

test('cursor paging (infinite scroll) maps to the admin page and keeps cursor-mode fields', async () => {
  const first = await request(app).get('/api/images').query({ category: 'wedding', limit: 1 }).expect(200);
  assert.ok(first.body.nextCursor);
  const next = await request(app).get('/api/images').query({ category: 'wedding', limit: 1, cursor: first.body.nextCursor }).expect(200);
  assert.deepEqual(admin.calls.at(-1).query, { category: 'wedding', page: '2', limit: '1' });
  assert.deepEqual(
    [next.body.pagination.currentPage, next.body.pagination.hasPrevPage, next.body.pagination.nextPage, next.body.pagination.prevPage],
    [null, null, null, null]
  );
  assert.equal(next.body.hasNextPage, false);
  // the cached page-mode answer was not changed by the cursor request
  const again = await request(app).get('/api/images').query({ category: 'wedding', limit: 1, page: 2 }).expect(200);
  assert.equal(again.body.pagination.currentPage, 2);
});

test('answers are cached per platform (one admin call per TTL)', async () => {
  await request(app).get('/api/categories').set('x-platform', 'android').expect(200);
  await request(app).get('/api/categories').set('x-platform', 'android').expect(200);
  await request(app).get('/api/categories').set('x-platform', 'ios').expect(200);
  assert.equal(admin.calls.length, 2);
});

for (const mode of ['401', '500', 'html', 'down', 'slow']) {
  test(`admin ${mode}: falls back to the MongoDB catalog, key not logged`, async () => {
    errors.length = 0;
    admin.mode = mode;
    const port = server.address().port;
    if (mode === 'down') config.catalogSourceUrl = 'http://127.0.0.1:1/api/v1';
    try {
      const r = await request(app).get('/api/categories').expect(200);
      assert.deepEqual(r.body, mongoCategories);
      noKeyIn(r);
    } finally {
      config.catalogSourceUrl = `http://127.0.0.1:${port}/api/v1`;
    }
    assert.ok(errors.length <= 1 && errors.every((e) => !e.includes(KEY)));
  });
}

test('admin outage after a good answer: the last good copy is served', async () => {
  await request(app).get('/api/categories').expect(200);
  const ttl = config.catalogCacheTtl;
  config.catalogCacheTtl = 0; // expire it
  admin.mode = '500';
  try {
    assert.deepEqual((await request(app).get('/api/categories').expect(200)).body, CATS);
  } finally {
    config.catalogCacheTtl = ttl;
  }
});

test('/hair is served from disk when the hair settings are not set (admin not called)', async () => {
  const r = await request(app).get('/hair/api/images').query({ category: 'beard' }).expect(200);
  assert.equal(r.body.success, true);
  assert.ok(r.body.images.length > 0 && r.body.images.every((i) => i.afterImage.startsWith('/images/Beard/')));
  const v = await request(app).get('/hair/api/videos').query({ category: 'HomeVideo' }).expect(200);
  assert.ok(v.body.videos.every((i) => i.url.startsWith('/videos/homeVideo/')));
  assert.equal(admin.calls.length, 0);
});

test('/hair through the real app: Beard from the admin; videos fall back to disk when the admin has no /home', async () => {
  // The hair section reads the same names from the environment (production .env: CATALOG_BASE_URL + CATALOG_API_KEY).
  process.env.CATALOG_BASE_URL = config.catalogSourceUrl.replace(/\/api\/v1$/, '');
  process.env.CATALOG_API_KEY = KEY;
  try {
    const r = await request(app).get('/hair/api/images').query({ category: 'beard' }).expect(200);
    assert.deepEqual(r.body.images.map((i) => [i.title, i.afterImage, i.beforeImage]), [['Goatee', '/images/_media/w/beard_goatee.jpg', '/images/_media/b/common.jpg']]);
    const redirect = await request(app).get('/hair/images/_media/w/beard_goatee.jpg').expect(302);
    assert.equal(redirect.headers.location, `${S}w/beard_goatee.jpg`);
    const v = await request(app).get('/hair/api/videos').query({ category: 'HomeVideo' }).expect(200);
    assert.ok(v.body.count > 0 && v.body.videos.every((i) => i.url.startsWith('/videos/homeVideo/')), 'admin /home missing -> disk');
    noKeyIn(r);
    noKeyIn(v);
    assert.ok(admin.calls.some((c) => c.path === '/api/v1/home' && c.key === KEY));
  } finally {
    delete process.env.CATALOG_BASE_URL;
    delete process.env.CATALOG_API_KEY;
  }
});
