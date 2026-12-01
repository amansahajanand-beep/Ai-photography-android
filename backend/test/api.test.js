import './env.js'; // must stay first: sets env before config is loaded
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RedisMock from 'ioredis-mock';
import { connectDb, mongoose } from '../src/db.js';
import * as cache from '../src/cache.js';
import { createRequire } from 'node:module';
import app from '../src/app.js';

const hairDb = createRequire(import.meta.url)('../src/hair/config/db.js');
import Image from '../src/models/Image.js';
import { seed, collectFiles, buildCarousel } from '../scripts/seed.js';

let mongod;
const files = collectFiles([path.resolve(import.meta.dirname, '../../New Json')]);
// Top Carousel templates are stored as images too (canonical: false, so they are not in the all-images feed).
const CAROUSEL_TEMPLATES = buildCarousel(path.resolve(import.meta.dirname, '../../New Json/Top Caraosel')).reduce((n, m) => n + m.templates.length, 0);

before(async () => {
  mongod = await MongoMemoryServer.create();
  await connectDb(mongod.getUri('t'));
  process.env.HAIR_MONGODB_URI = mongod.getUri('hair');
  await hairDb.connectDB();
  cache.init(new RedisMock());
  await seed(files);
});
after(async () => {
  await cache.close();
  await hairDb.disconnectDB();
  await mongoose.disconnect();
  await mongod.stop();
});

test('seed is idempotent (no duplicates)', async () => {
  const before = await Image.countDocuments();
  const r = await seed(files);
  assert.equal(r.inserted, 0);
  assert.equal(await Image.countDocuments(), before);
  assert.equal(before, 89 + CAROUSEL_TEMPLATES); // JSON categories + hair-backend folder images (Beard / Hairstyle / Fun) + Top Carousel templates
});

test('categories: AI Photography group = LinkedIn Headshot / Old Money + Top Carousel Christmas / Cinematic (80s & 90s hidden)', async () => {
  const r = await request(app).get('/api/categories').expect(200);
  const p = r.body.data.find((c) => c.id === 'ai_photography');
  assert.deepEqual(p.children.map((c) => c.id), ['christmas', 'cinematic', 'linkedin_headshot', 'old_money']);
  assert.deepEqual(p.children.slice(2).map((c) => [c.name, c.subTitle, c.imageCount]), [
    ['LinkedIn Headshot', 'Create A Polishes Professional Portrait', 6],
    ['Old Money', 'Quiet luxury, timeless portraits', 6],
  ]);
  const xmas = p.children.find((c) => c.id === 'christmas');
  assert.ok(xmas.preview_url && xmas.media_type && xmas.timing); // same fields as in the Top Carousel group
  assert.equal(p.imageCount, p.children.reduce((n, c) => n + c.imageCount, 0));
  // the Top Carousel group still lists them too (same records, no copies)
  const tc = r.body.data.find((c) => c.id === 'top_carousel');
  assert.ok(['christmas', 'cinematic'].every((id) => tc.children.some((k) => k.id === id)));
  assert.equal(JSON.stringify(r.body).includes('80s_90s'), false);
  const one = (await request(app).get('/api/categories/ai_photography').expect(200)).body.data;
  assert.deepEqual(one.children.map((c) => c.id), ['christmas', 'cinematic', 'linkedin_headshot', 'old_money']);

  let cursor;
  const cats = new Set();
  let n = 0;
  do {
    const g = await request(app).get('/api/images').query({ category: 'ai_photography', limit: 50, cursor }).expect(200);
    g.body.data.forEach((i) => cats.add(i.category));
    n += g.body.data.length;
    cursor = g.body.nextCursor;
  } while (cursor);
  assert.equal(n, p.imageCount);
  assert.deepEqual([...cats].sort(), ['christmas', 'cinematic', 'linkedin_headshot', 'old_money']);
  const paged = await request(app).get('/api/images').query({ category: 'ai_photography', limit: 5 }).expect(200);
  assert.equal(paged.body.data.length, 5);
  assert.equal(paged.body.pagination.totalCount, p.imageCount);
  assert.equal(paged.body.pagination.hasNextPage, true);
  // images of the added categories are the Top Carousel records: same ids as through their own category
  for (const id of ['christmas', 'cinematic']) {
    const direct = (await request(app).get('/api/images').query({ category: id, limit: 50 }).expect(200)).body.data;
    assert.equal(direct.length, p.children.find((c) => c.id === id).imageCount);
  }
  // hidden from the lists, but its records are untouched and still fetchable by id
  const old = await request(app).get('/api/images?category=80s_90s&limit=50').expect(200);
  assert.equal(old.body.data.length, 7);
});

test('categories: Hairstyle group nests men/women/baby', async () => {
  const r = await request(app).get('/api/categories').expect(200);
  const ids = r.body.data.map((c) => c.id);
  assert.deepEqual(ids, ['ai_photography', 'ai_beard_styling', 'hairstyle', 'ai_skin_enhancement', 'cartoon_yourself', 'top_carousel', 'fun']);
  const h = r.body.data.find((c) => c.id === 'hairstyle');
  assert.deepEqual(h.children.map((c) => [c.id, c.name, c.imageCount]), [['hairstyle_men', 'Men', 2], ['hairstyle_women', 'Women', 1], ['hairstyle_baby', 'Baby', 1]]);
  assert.equal(h.imageCount, 4);
  const f = r.body.data.find((c) => c.id === 'fun');
  assert.deepEqual(f.children.map((c) => [c.id, c.name, c.imageCount]), [['fun_men', 'Men', 1], ['fun_women', 'Women', 1], ['fun_baby', 'Baby', 1]]);
  const fe = await request(app).get('/api/images?category=fun').expect(200);
  assert.equal(fe.body.data.length, 3);
  assert.match(fe.body.data[0].before_image, /before_men_image\.png$/);
  const g = await request(app).get('/api/categories/hairstyle').expect(200);
  assert.equal(g.body.data.children.length, 3);
  const d = await request(app).get('/api/categories/hairstyle_men').expect(200);
  assert.equal(d.body.data.colors.length, 21);
  assert.deepEqual(Object.keys(d.body.data.colors[0]).sort(), ['id', 'name', 'prompt']);
  await request(app).get('/api/categories/nope').expect(404);
});

test('group listing returns all child images; empty child is fine', async () => {
  let cursor;
  let n = 0;
  const cats = new Set();
  do {
    const r = await request(app).get('/api/images').query({ category: 'hairstyle', limit: 50, cursor }).expect(200);
    r.body.data.forEach((i) => cats.add(i.category));
    n += r.body.data.length;
    cursor = r.body.nextCursor;
  } while (cursor);
  assert.equal(n, 4);
  assert.deepEqual([...cats].sort(), ['hairstyle_baby', 'hairstyle_men', 'hairstyle_women']);
  const e = await request(app).get('/api/images?category=hairstyle_baby').expect(200);
  assert.equal(e.body.data.length, 1);
});

test('cursor pagination walks a category without gaps or repeats', async () => {
  const ids = [];
  let cursor;
  let pages = 0;
  do {
    const r = await request(app).get('/api/images').query({ category: 'hairstyle_women', limit: 50, cursor }).expect(200);
    ids.push(...r.body.data.map((i) => i.id));
    cursor = r.body.nextCursor;
    pages++;
    assert.equal(r.body.hasNextPage, cursor !== null);
  } while (cursor);
  assert.equal(pages, 1);
  assert.equal(ids.length, 1);
});

test('list items carry every JSON field with the JSON names, incl. prompts', async () => {
  const r = await request(app).get('/api/images?category=80s_90s&limit=2').expect(200);
  const i = r.body.data[0];
  assert.deepEqual(Object.keys(i).sort(), [
    'aspect_ratio', 'category', 'cost_coins', 'gender', 'id', 'min_people', 'name',
    'num_inputs', 'preview_url', 'style_desc_prompt', 'style_title_prompt',
  ]);
  assert.equal(i.id, 'retro_80s_lounge');
  assert.equal(i.preview_url, 'https://cdn.test/Images/80s%20%26%2090s/Retro%2080s%20Lounge.jpg');
  assert.equal(i.num_inputs, 1);
  assert.equal(i.min_people, 1);
  assert.match(i.style_title_prompt, /1980s/);
  assert.ok(i.style_desc_prompt.length > 20);
  const h = await request(app).get('/api/images?category=hairstyle_men&limit=1').expect(200);
  assert.equal(h.body.data[0].value, 'Afro'); // hairstyle comes from the hair-backend folders
  assert.match(h.body.data[0].preview_url, /\/hair\/images\/Home\/Male\//);
  const b = await request(app).get('/api/images?category=ai_beard_styling&limit=5').expect(200);
  assert.deepEqual(b.body.data.map((i) => i.value), ['Goatee']);
  assert.match(b.body.data[0].before_image, /Beard\/common_image\.png$/);
});

test('all-images feed excludes duplicate templates', async () => {
  let cursor, total = 0;
  do {
    const r = await request(app).get('/api/images').query({ limit: 50, cursor }).expect(200);
    total += r.body.data.length;
    cursor = r.body.nextCursor;
  } while (cursor);
  assert.equal(total, 89);
});

test('image detail by JSON template id', async () => {
  const r = await request(app).get('/api/images/founder').expect(200);
  assert.equal(r.body.data.id, 'founder');
  assert.equal(r.body.data.category, 'linkedin_headshot');
  assert.equal(r.body.data.num_inputs, 1);
  assert.ok(r.body.data.style_title_prompt.length > 20);
  const d = await request(app).get('/api/images/hairstyle_men_Pompadour_4').expect(200);
  assert.equal(d.body.data.category, 'hairstyle_men');
  await request(app).get('/api/images/bad%20id').expect(400);
  await request(app).get('/api/images/does_not_exist').expect(404);
});

test('validation errors', async () => {
  await request(app).get('/api/images?limit=0').expect(400);
  await request(app).get('/api/images?limit=999').expect(400);
  await request(app).get('/api/images?cursor=!!!').expect(400);
  const r = await request(app).get('/api/images?cursor=bm90YW51bWJlcg').expect(400);
  assert.equal(r.body.error.code, 'INVALID_CURSOR');
  await request(app).get('/api/images?category=zzz').expect(404);
});

test('queries use indexes (no collection scan)', async () => {
  for (const [filter, idx] of [
    [{ categoryId: 'hairstyle_men', seq: { $gt: 5 } }, 'categoryId_1_seq_1'],
    [{ canonical: true, seq: { $gt: 5 } }, 'canonical_1_seq_1'],
  ]) {
    const e = await Image.find(filter).sort({ seq: 1 }).limit(21).explain('queryPlanner');
    assert.match(JSON.stringify(e.queryPlanner.winningPlan), new RegExp(idx));
    assert.doesNotMatch(JSON.stringify(e.queryPlanner.winningPlan), /COLLSCAN/);
  }
});

test('seed removes categories/images that are no longer in the JSON', async () => {
  const Category = (await import('../src/models/Category.js')).default;
  await Category.create({ _id: 'home_top_row', name: 'Home Top Row', imageCount: 1, order: 99 });
  await Image.create({ templateId: '80s_icon', categoryId: 'ai_photography', name: 'Old', previewPath: '/x.jpg', seq: 9999 });
  const r = await seed(files);
  assert.equal(r.removedCategories, 1);
  assert.equal(r.removedImages, 1);
  assert.equal(await Image.countDocuments(), 89 + CAROUSEL_TEMPLATES);
  await request(app).get('/api/images/80s_icon').expect(404);
});

test('every preview image exists in public/templates and is served', async () => {
  const fs = await import('node:fs');
  const { data } = (await request(app).get('/api/categories').expect(200)).body;
  // a group lists its children; top_carousel is a group that also has images of its own, so its id is checked too
  const ids = data.flatMap((c) => (c.children ? [...(c.id === 'top_carousel' ? [c.id] : []), ...c.children.map((k) => k.id)] : [c.id]));
  for (const category of ['linkedin_headshot', 'old_money', 'christmas', 'cinematic', 'cartoon_yourself', 'top_carousel']) {
    assert.ok(ids.includes(category), category);
    const r = await request(app).get('/api/images').query({ category, limit: 50 }).expect(200);
    for (const i of r.body.data) {
      const file = decodeURIComponent(new URL(i.preview_url).pathname); // /Images/<Category>/<Name>.jpg
      assert.ok(fs.existsSync(path.resolve(import.meta.dirname, '../public' + file)), file);
    }
  }
  const img = await request(app).get('/Images/80s%20%26%2090s/Retro%2080s%20Lounge.jpg').expect(200);
  assert.match(img.headers['content-type'], /image\/jpeg/);
});

test('hair section (from hair-backend) is served under /hair', async () => {
  const info = await request(app).get('/hair/').expect(200);
  assert.equal(info.body.message, 'Hair API 🚀');
  const c = await request(app).get('/hair/api/categories').expect(200);
  assert.deepEqual(c.body.categories, ['Beard', 'Fun', 'Home']);
  const b = await request(app).get('/hair/api/images/beard').expect(200);
  assert.deepEqual(b.body.images.map((i) => i.value).sort(), ['Goatee', 'common_image']);
  await request(app).get('/hair/api/images?category=beard').expect(200);
  await request(app).get('/hair/images/Beard/Goatee%20(Goatee).png').expect(200);
  await request(app).get('/hair/images/Beard/nope.png').expect(404);
  await request(app).get('/hair/images/..%2F..%2Fetc%2Fpasswd').expect(404);
  const v = await request(app).get('/hair/api/videos/homevideo').expect(200);
  assert.equal(v.body.videos.length, 1);
  await request(app).get('/hair/videos/homeVideo/home_video1.webp').expect(200);
  const l = await request(app).post('/hair/api/check-free-limit').send({}).expect(400);
  assert.equal(l.body.message, 'device_id is required');
  await request(app).post('/hair/api/register-device').send({ device_id: 'bad id!' }).expect(400);
  const first = await request(app).post('/hair/api/register-device').send({ device_id: 'dev-1', platform: 'android' }).expect(201);
  assert.equal(first.body.data.is_new_user, true);
  assert.equal(first.body.data.tokens, 50);
  const again = await request(app).post('/hair/api/register-device').send({ device_id: 'dev-1' }).expect(200);
  assert.equal(again.body.data.is_new_user, false);
  assert.equal(again.body.data.tokens, 50);
  const other = await request(app).post('/hair/api/check-free-limit').send({ device_id: 'dev-2' }).expect(201);
  assert.equal(other.body.data.tokens, 50);
  const race = await Promise.all([1, 2, 3, 4].map(() => request(app).post('/hair/api/register-device').send({ device_id: 'dev-race' })));
  assert.equal(race.filter((r) => r.body.data?.is_new_user).length, 1);
  await request(app).get('/hair/nope').expect(404);
});

test('page-based pagination returns totals', async () => {
  const r1 = await request(app).get('/api/images?category=cartoon_yourself&page=1&limit=20').expect(200);
  assert.deepEqual(r1.body.pagination, {
    currentPage: 1, limit: 20, totalCount: 49, totalPages: 3,
    hasNextPage: true, hasPrevPage: false, nextPage: 2, prevPage: null,
  });
  assert.equal(r1.body.data.length, 20);
  const r3 = await request(app).get('/api/images?category=cartoon_yourself&page=3&limit=20').expect(200);
  assert.equal(r3.body.data.length, 9);
  assert.deepEqual([r3.body.pagination.hasNextPage, r3.body.pagination.prevPage], [false, 2]);
  const r4 = await request(app).get('/api/images?category=cartoon_yourself&page=4&limit=20').expect(200);
  assert.deepEqual(r4.body.data, []);
  await request(app).get('/api/images?page=0').expect(400);
});
