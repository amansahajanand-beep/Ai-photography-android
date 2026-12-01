import './env.js'; // must stay first: sets env before config is loaded
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RedisMock from 'ioredis-mock';
import { connectDb, mongoose } from '../src/db.js';
import * as cache from '../src/cache.js';
import app from '../src/app.js';
import config from '../src/config.js';
import Category from '../src/models/Category.js';
import Image from '../src/models/Image.js';
import { mp4Duration, mp4DurationCached, formatHMS } from '../src/utils/mp4.js';
import { seed, collectFiles } from '../scripts/seed.js';

const GROUP = 'top_carousel'; // the festivals are children of the existing top_carousel category
const CATEGORY_IDS = ['ai_photography', 'ai_beard_styling', 'hairstyle', 'ai_skin_enhancement', 'cartoon_yourself', 'top_carousel', 'fun'];
const OLD_TOP_CAROUSEL_IMAGES = 5; // the images top_carousel already had
const root = path.resolve(import.meta.dirname, '../../New Json');
const dir = path.join(root, 'Top Caraosel');
const files = collectFiles([root]);
const publicDir = path.resolve(import.meta.dirname, '../public');
const main = JSON.parse(fs.readFileSync(path.join(dir, 'main.json'), 'utf8')).data;
const defaultOrder = main.map((m) => m.id);
const admin = { 'x-admin-key': 'test-admin-key' };

const group = async () => (await request(app).get('/api/categories').expect(200)).body.data.find((c) => c.id === GROUP);
const ids = async () => (await group()).children.map((c) => c.id);
const resetOrder = () => request(app).put('/admin/top-carousel/order').set(admin).send({ order: defaultOrder }).expect(200);

let mongod;
before(async () => {
  config.carouselDir = dir;
  mongod = await MongoMemoryServer.create();
  await connectDb(mongod.getUri('t'));
  cache.init(new RedisMock());
  await seed(files);
});
after(async () => {
  await cache.close();
  await mongoose.disconnect();
  await mongod.stop();
});

test('GET /api/categories: top_carousel has one child per main.json entry, no extra category', async () => {
  const r = await request(app).get('/api/categories').expect(200);
  const top = r.body.data;
  assert.deepEqual(top.map((c) => c.id), CATEGORY_IDS); // no new top-level category, same positions
  const g = top.find((c) => c.id === GROUP);
  assert.equal(g.name, 'Top Carousel');
  assert.deepEqual(g.children.map((c) => c.id), defaultOrder);
  assert.equal(g.imageCount, OLD_TOP_CAROUSEL_IMAGES + g.children.reduce((n, c) => n + c.imageCount, 0));
  g.children.forEach((c, i) => {
    assert.equal(c.name, main[i].name);
    assert.equal(c.subTitle, main[i].subTitle);
    assert.ok(c.imageCount > 0);
    assert.equal(c.media_type, 'video');
    assert.match(c.preview_url, /^https:\/\/cdn\.test\/Videos\/Top%20Carousel\/.+\.mp4$/);
    assert.match(c.timing, /^\d{2}:\d{2}:\d{2}$/);
  });
});

test('other categories are unchanged; top_carousel still has its own images', async () => {
  const top = (await request(app).get('/api/categories').expect(200)).body.data;
  for (const c of top) {
    for (const k of ['preview_url', 'media_type', 'timing']) assert.equal(c[k], undefined, `${c.id}.${k}`); // only the festival children carry these
    if (c.id !== GROUP) for (const k of c.children || []) assert.equal(k.timing === undefined, !(c.id === 'ai_photography' && ['christmas', 'cinematic'].includes(k.id)), `${c.id}/${k.id}`); // AI Photography lists the Christmas / Cinematic festivals
  }
  const own = (await request(app).get('/api/images').query({ category: GROUP, limit: 50 }).expect(200)).body.data.filter((i) => i.category === GROUP);
  assert.equal(own.length, OLD_TOP_CAROUSEL_IMAGES); // same 5 templates, still category "top_carousel"
  const expected = JSON.parse(fs.readFileSync(path.join(root, 'top_carousel_templates.json'), 'utf8')).categories[0].templates.map((t) => t.id);
  assert.deepEqual(own.map((i) => i.id), expected); // same templates, same order, same ids as the JSON
});

test('GET /api/categories/:id returns the entry (video + timing) or top_carousel with all festivals', async () => {
  const d = (await request(app).get(`/api/categories/${main[2].id}`).expect(200)).body.data;
  assert.equal(d.id, main[2].id);
  assert.equal(d.media_type, 'video');
  assert.match(d.timing, /^\d{2}:\d{2}:\d{2}$/);
  const g = (await request(app).get(`/api/categories/${GROUP}`).expect(200)).body.data;
  assert.deepEqual(g.children.map((c) => c.id), defaultOrder);
});

test('GET /api/categories/top_carousel: every record carries its image URLs; nothing else changes', async () => {
  const d = (await request(app).get(`/api/categories/${GROUP}`).expect(200)).body.data;
  assert.deepEqual(d.children.map((c) => c.id), defaultOrder);
  assert.equal(d.images, undefined); // the category's own images are not repeated here (they stay in /api/images?category=top_carousel)
  assert.equal(d.imageCount, d.children.reduce((n, c) => n + c.images.length, 0)); // the count matches the images shown
  for (const c of d.children) {
    assert.equal(c.images.length, c.imageCount);
    assert.ok(c.images.length > 0);
    for (const u of c.images) assert.equal(typeof u, 'string'); // plain URLs, not objects
    for (const u of c.images) assert.match(u, /^https:\/\/cdn\.test\/Images\/Top%20Carousel\/.+\.jpg$/);
    assert.equal(c.media_type, 'video'); // still has the video fields
  }
  // the same URLs, in the same order, as /api/images?category=<entry>
  for (const [i, m] of main.entries()) {
    const viaImages = (await request(app).get('/api/images').query({ category: m.id, limit: 50 })).body.data;
    assert.deepEqual(d.children[i].images, viaImages.map((t) => t.preview_url));
  }
  // other responses have no "images" field
  const list = (await request(app).get('/api/categories').expect(200)).body.data;
  for (const c of list) {
    assert.equal(c.images, undefined, c.id);
    for (const k of c.children || []) assert.equal(k.images, undefined, k.id);
  }
  assert.equal((await request(app).get(`/api/categories/${main[0].id}`).expect(200)).body.data.images, undefined);
  assert.equal((await request(app).get('/api/categories/hairstyle').expect(200)).body.data.children[0].images, undefined);
});

test('GET /api/images?category=<entry> returns only that entry templates', async () => {
  const r = await request(app).get('/api/images').query({ category: main[2].id, limit: 50 }).expect(200);
  assert.equal(r.body.data.length, r.body.pagination.totalCount);
  assert.ok(r.body.data.length > 0);
  for (const t of r.body.data) {
    assert.equal(t.category, main[2].id);
    assert.match(t.preview_url, /^https:\/\/cdn\.test\/Images\/Top%20Carousel\//);
    assert.ok(t.id && t.name && t.style_title_prompt);
  }
  const page = await request(app).get('/api/images').query({ category: main[2].id, limit: 2, page: 2 }).expect(200);
  assert.equal(page.body.pagination.currentPage, 2);
  assert.equal(page.body.pagination.totalPages, Math.ceil(r.body.data.length / 2));
});

test('GET /api/images?category=top_carousel returns its own images and every festival; the all-images feed stays free of festival templates', async () => {
  const r = await request(app).get('/api/images').query({ category: GROUP, limit: 50 }).expect(200);
  assert.deepEqual([...new Set(r.body.data.map((t) => t.category))].sort(), [GROUP, ...defaultOrder].sort());
  assert.equal(r.body.pagination.totalCount, (await group()).imageCount);
  assert.equal(await Image.countDocuments({ categoryId: { $in: defaultOrder }, canonical: true }), 0);
  let cursor;
  const seen = new Set();
  do {
    const f = await request(app).get('/api/images').query({ limit: 50, cursor }).expect(200);
    f.body.data.forEach((t) => seen.add(t.category));
    cursor = f.body.nextCursor;
  } while (cursor);
  for (const id of defaultOrder) assert.ok(!seen.has(id), id);
  assert.ok(seen.has(GROUP)); // top_carousel own images are still in the feed
});

test('a carousel template can be fetched by id; unknown ids still 404', async () => {
  const one = (await request(app).get('/api/images').query({ category: main[0].id, limit: 1 })).body.data[0];
  const r = await request(app).get(`/api/images/${one.id}`).expect(200);
  assert.equal(r.body.data.category, main[0].id);
  await request(app).get('/api/images/does_not_exist').expect(404);
  await request(app).get('/api/categories/nope').expect(404);
});

test('there is no separate top-carousel API any more', async () => {
  await request(app).get('/api/top-carousel').expect(404);
  await request(app).get('/api/categories/top-carousel').expect(404); // no category with that id
});

test('every media path resolves to a real file and is served', async () => {
  const cats = await Category.find({ parent: GROUP }).lean();
  const imgs = await Image.find({ categoryId: { $in: defaultOrder } }).lean();
  const paths = [...cats.map((c) => c.previewPath), ...imgs.map((i) => i.previewPath)];
  assert.ok(paths.length > cats.length);
  for (const p of paths) {
    assert.ok(fs.existsSync(path.join(publicDir, decodeURIComponent(p))), `missing file for ${p}`);
    const res = await request(app).get(p).set('Range', 'bytes=0-9').expect(206); // static handler supports Range (video seeking)
    assert.ok(res.headers['content-range'].startsWith('bytes 0-9/'));
  }
  const video = await request(app).get(cats[0].previewPath).set('Range', 'bytes=0-9');
  assert.match(video.headers['content-type'], /video\/mp4/);
  const img = await request(app).get(imgs[0].previewPath).expect(200);
  assert.match(img.headers['content-type'], /image\/jpeg/);
});

test('timing is the video duration as HH:MM:SS', async () => {
  const cats = await Category.find({ parent: GROUP }).lean();
  const list = (await group()).children;
  for (const c of cats) {
    const real = mp4Duration(path.join(publicDir, decodeURIComponent(c.previewPath)));
    assert.ok(real > 1, `no duration for ${c.previewPath}`);
    assert.equal(list.find((x) => x.id === c._id).timing, formatHMS(real));
    assert.equal((await request(app).get(`/api/categories/${c._id}`).expect(200)).body.data.timing, formatHMS(real));
  }
  assert.equal(mp4Duration('does-not-exist.mp4'), undefined);
});

test('formatHMS', () => {
  assert.equal(formatHMS(0), '00:00:00');
  assert.equal(formatHMS(17.33), '00:00:17');
  assert.equal(formatHMS(17.6), '00:00:18');
  assert.equal(formatHMS(59.4), '00:00:59');
  assert.equal(formatHMS(61), '00:01:01');
  assert.equal(formatHMS(3725), '01:02:05');
  assert.equal(formatHMS(undefined), undefined);
  assert.equal(formatHMS(-1), undefined);
});

test('replacing the video file changes the timing by itself (no re-seed)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vid-'));
  const file = path.join(tmp, 'v.mp4');
  try {
    const v = (id) => path.join(publicDir, 'Videos', 'Top Carousel', `${id}_magic_2k.mp4`);
    fs.copyFileSync(v('cinematic'), file);
    assert.equal(formatHMS(mp4DurationCached(file)), '00:00:21');
    fs.copyFileSync(v('diwali'), file); // "upload" a different video over the same path
    assert.equal(formatHMS(mp4DurationCached(file)), '00:00:17');
    fs.rmSync(file);
    assert.equal(mp4DurationCached(file), undefined);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('seed is idempotent for the carousel', async () => {
  const cats = await Category.countDocuments();
  const imgs = await Image.countDocuments();
  const r = await seed(files);
  assert.equal(r.inserted, 0);
  assert.equal(await Category.countDocuments(), cats);
  assert.equal(await Image.countDocuments(), imgs);
  assert.deepEqual(await ids(), defaultOrder);
});

test('admin: key required', async () => {
  const body = { order: defaultOrder };
  assert.equal((await request(app).put('/admin/top-carousel/order').send(body).expect(401)).body.error.code, 'UNAUTHORIZED');
  await request(app).put('/admin/top-carousel/order').set('x-admin-key', 'wrong').send(body).expect(401);
  await request(app).patch(`/admin/top-carousel/${main[0].id}/position`).send({ position: 1 }).expect(401);
  assert.deepEqual(await ids(), defaultOrder); // nothing changed
});

test('admin: move any entry to a position (nothing hard-coded), others keep their order', async () => {
  const target = main[2].id;
  const r = await request(app).patch(`/admin/top-carousel/${target}/position`).set(admin).send({ position: 1 }).expect(200);
  const expected = [target, ...defaultOrder.filter((i) => i !== target)];
  assert.deepEqual(r.body.data.map((i) => i.id), expected);
  assert.deepEqual(r.body.data.map((i) => i.position), expected.map((_, i) => i + 1));
  assert.deepEqual(await ids(), expected); // /api/categories reflects it (cache was invalidated)
  const gr = (await request(app).get(`/api/categories/${GROUP}`).expect(200)).body.data;
  assert.deepEqual(gr.children.map((c) => c.id), expected);
  const r2 = await request(app).patch(`/admin/top-carousel/${main[3].id}/position`).set(admin).send({ position: 2 }).expect(200);
  assert.deepEqual(r2.body.data.map((i) => i.id), [target, main[3].id, main[0].id, main[1].id]);
});

test('admin: order survives re-seeding', async () => {
  const before = await ids();
  await seed(files);
  assert.deepEqual(await ids(), before);
});

test('admin: full order; listed first, unlisted keep relative order', async () => {
  await resetOrder();
  assert.deepEqual(await ids(), defaultOrder);
  const r = await request(app).put('/admin/top-carousel/order').set(admin).send({ order: [main[3].id, main[1].id] }).expect(200);
  assert.deepEqual(r.body.data.map((i) => i.id), [main[3].id, main[1].id, main[0].id, main[2].id]);
  await resetOrder();
});

test('admin: invalid requests change nothing', async () => {
  const put = (b) => request(app).put('/admin/top-carousel/order').set(admin).send(b);
  const patch = (id, b) => request(app).patch(`/admin/top-carousel/${id}/position`).set(admin).send(b);
  const before = await ids();
  assert.equal((await put({ order: ['nope'] }).expect(404)).body.error.code, 'CAROUSEL_ITEM_NOT_FOUND');
  assert.equal((await put({ order: [main[0].id, main[0].id] }).expect(400)).body.error.code, 'VALIDATION_ERROR');
  assert.equal((await put({ order: ['ai_photography'] }).expect(404)).body.error.code, 'CAROUSEL_ITEM_NOT_FOUND'); // other categories cannot be reordered here
  await put({ order: [] }).expect(400);
  await put({}).expect(400);
  await patch('nope', { position: 1 }).expect(404);
  await patch(main[0].id, { position: 0 }).expect(400);
  await patch(main[0].id, { position: 99 }).expect(400);
  await patch(main[0].id, { position: 'x' }).expect(400);
  await patch(main[0].id, {}).expect(400);
  const bad = await request(app).put('/admin/top-carousel/order').set(admin).set('Content-Type', 'application/json').send('{bad');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'INVALID_REQUEST');
  assert.deepEqual(await ids(), before);
});

test('new entries are appended, removed entries are deleted, existing order is kept', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carousel-'));
  try {
    const entries = main.slice(0, 3);
    for (const m of entries) fs.copyFileSync(path.join(dir, `${m.id}_templates.json`), path.join(tmp, `${m.id}_templates.json`));
    fs.writeFileSync(path.join(tmp, 'main.json'), JSON.stringify({ data: entries }));
    await resetOrder();
    config.carouselDir = tmp;
    const r = await seed(files);
    assert.equal(r.removedCategories, 1);
    assert.deepEqual(await ids(), entries.map((e) => e.id));
    assert.equal(await Image.countDocuments({ categoryId: main[3].id }), 0);
    config.carouselDir = dir; // the removed entry comes back at the end
    await seed(files);
    const after = await ids();
    assert.equal(after.length, main.length);
    assert.equal(after[after.length - 1], main[3].id);
  } finally {
    config.carouselDir = dir;
    fs.rmSync(tmp, { recursive: true, force: true });
    await resetOrder();
  }
});

test('TOP_CAROUSEL_FIRST puts the listed entries first in /api/categories; the rest keep their order', async () => {
  await resetOrder();
  try {
    const first = main[2].id;
    config.carouselFirst = [first];
    assert.deepEqual(await ids(), [first, ...defaultOrder.filter((i) => i !== first)]);
    const gr = (await request(app).get(`/api/categories/${GROUP}`).expect(200)).body.data;
    assert.equal(gr.children[0].id, first);

    config.carouselFirst = [main[3].id, main[1].id]; // several: in the listed order
    assert.deepEqual(await ids(), [main[3].id, main[1].id, main[0].id, main[2].id]);

    config.carouselFirst = ['not-a-real-id', first]; // unknown ids are ignored, no error
    assert.deepEqual(await ids(), [first, ...defaultOrder.filter((i) => i !== first)]);

    config.carouselFirst = [];
    assert.deepEqual(await ids(), defaultOrder); // setting removed -> back to the stored order
  } finally {
    config.carouselFirst = [];
  }
});

test('TOP_CAROUSEL_FIRST does not change the stored order or the admin API, and not other categories', async () => {
  try {
    config.carouselFirst = [main[2].id];
    await request(app).put('/admin/top-carousel/order').set(admin).send({ order: [main[1].id] }).expect(200);
    const stored = (await Category.find({ parent: GROUP }).sort({ order: 1 }).lean()).map((c) => c._id);
    assert.deepEqual(stored, [main[1].id, main[0].id, main[2].id, main[3].id]);
    assert.equal((await ids())[0], main[2].id); // the setting still wins in the response
    const top = (await request(app).get('/api/categories').expect(200)).body.data.map((c) => c.id);
    assert.deepEqual(top, CATEGORY_IDS);
    config.carouselFirst = [];
    assert.deepEqual(await ids(), stored);
  } finally {
    config.carouselFirst = [];
    await resetOrder();
  }
});
