// Home / Intro / Premium / Get-coins / Pro media (/hair/api/videos) read from the admin panel's /api/v1/home,
// with a mocked admin (no network, no DB). Uses the real videos folder on disk as the "before" picture.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HOME = '../src/hair/utils/hairApi/adminHome.js';
const CATALOG = '../src/hair/utils/hairApi/adminCatalog.js';
const CONTROLLER = '../src/hair/controllers/hairApi/videoController.js';
const S = 'https://abc123.supabase.co/storage/v1/object/public/media/';

const videoService = require('../src/hair/utils/hairApi/videoService.js');
const metadata = require('../src/hair/utils/hairApi/imagesMetadata.js');
const DISK = videoService.getVideosFromFolders();

const fresh = () => {
  for (const m of [HOME, CATALOG, CONTROLLER]) delete require.cache[require.resolve(m)];
  return { home: require(HOME), catalog: require(CATALOG), controller: require(CONTROLLER) };
};

// Admin groups as the import created them: one slot per file on disk, same order, same text.
const GROUP_OF = { get_coins: 'get_coins_videos', HomeImages: 'home_images', HomeVideo: 'home_videos', IntroImages: 'intro_images', IntroVideo: 'intro_videos', PremiumVideo: 'premium_videos', pro: 'pro_videos' };
function importedSlots() {
  const data = {};
  for (const [key, items] of Object.entries(DISK)) {
    data[GROUP_OF[key]] = items.map((it, i) => {
      const rel = decodeURIComponent(it.url).replace(/^\/videos\//, '');
      const meta = metadata[key]?.[it.title];
      return { slot_key: it.title, title: meta?.header, description: meta?.description, media_path: `imported/hair/videos/${rel}`, media_url: `${S}imported/hair/videos/${rel}`, media_type: 'image', sort_order: i };
    });
  }
  return data;
}

let admin; // { data } returned by /home, or 'down'
let calls;
const realFetch = globalThis.fetch;

beforeEach(() => {
  process.env.CATALOG_SOURCE_URL = 'https://admin.test/api/v1';
  process.env.CATALOG_SOURCE_KEY = 'k';
  global.videos = DISK;
  calls = [];
  admin = { data: importedSlots() };
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers });
    if (admin === 'down') throw new Error('connect ECONNREFUSED');
    if (String(url) === 'https://admin.test/api/v1/home') return Response.json(admin);
    return Response.json({ error: { code: 'NOT_FOUND' } }, { status: 404 });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.CATALOG_SOURCE_URL;
  delete process.env.CATALOG_SOURCE_KEY;
  delete global.videos;
});

// Calls a controller handler and returns { status, body }.
async function call(handler, query = {}, params = {}) {
  let status = 200; let body;
  const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await handler({ query, params }, res);
  return { status, body };
}

test('disk folders exist for the comparison', () => {
  assert.deepEqual(Object.keys(DISK), ['get_coins', 'HomeImages', 'HomeVideo', 'IntroImages', 'IntroVideo', 'PremiumVideo', 'pro']);
});

test('disabled without CATALOG_SOURCE_URL/KEY: the disk response, admin not called', async () => {
  delete process.env.CATALOG_SOURCE_KEY;
  const { controller } = fresh();
  const r = await call(controller.getVideosByCategory);
  assert.equal(JSON.stringify(r.body), JSON.stringify({ success: true, data: DISK }));
  assert.equal(calls.length, 0);
});

test('imported admin content gives a response identical to today (keys, order, fields, URLs)', async () => {
  const { controller } = fresh();
  const all = await call(controller.getVideosByCategory);
  assert.equal(JSON.stringify(all.body), JSON.stringify({ success: true, data: DISK }));
  for (const key of Object.keys(DISK)) {
    const viaAdmin = await call(controller.getVideosByCategory, { category: key.toLowerCase() });
    delete process.env.CATALOG_SOURCE_KEY;
    const viaDisk = await call(fresh().controller.getVideosByCategory, { category: key.toLowerCase() });
    process.env.CATALOG_SOURCE_KEY = 'k';
    assert.equal(JSON.stringify(viaAdmin.body), JSON.stringify(viaDisk.body), key);
  }
  assert.equal(calls[0].headers['x-api-key'], 'k');
});

test('add, edit, reorder and remove in the admin are reflected', async () => {
  const d = admin.data;
  d.home_images = [
    { ...d.home_images[1], title: 'Edited header', description: 'Edited text' }, // reordered + edited
    d.home_images[0],
    { slot_key: 'summer_look', title: 'Summer look', description: 'New card', media_path: 'home/summer look.png', media_url: `${S}home/summer%20look.png`, media_type: 'image', sort_order: 9 }, // new upload
  ]; // home_image_3..5 deactivated or deleted
  const { controller } = fresh();
  const r = await call(controller.getVideosByCategory, { category: 'HomeImages' });
  assert.deepEqual(r.body, {
    success: true, category: 'HomeImages', count: 3,
    images: [
      { id: 1, url: '/videos/homeImages/home_image_2.png', title: 'home_image_2', header: 'Edited header', description: 'Edited text' },
      { id: 2, url: '/videos/homeImages/home_image_1.png', title: 'home_image_1', header: 'Baby ShortTwintails Hairstyle', description: metadata.HomeImages.home_image_1.description },
      { id: 3, url: '/images/_media/home/summer%20look.png', title: 'summer_look', header: 'Summer look', description: 'New card' },
    ],
  });
});

test('a group with nothing active is empty, not replaced by the disk folder', async () => {
  delete admin.data.premium_videos;
  const { controller } = fresh();
  const r = await call(controller.getVideosByCategory, { category: 'premiumvideo' });
  assert.deepEqual(r.body, { success: true, category: 'PremiumVideo', count: 0, videos: [] });
});

test('videos keep the "videos" key, unknown groups keep the 404', async () => {
  const { controller } = fresh();
  const v = await call(controller.getVideosByCategory, {}, { category: 'HomeVideo' });
  assert.deepEqual(Object.keys(v.body), ['success', 'category', 'count', 'videos']);
  const missing = await call(controller.getVideosByCategory, { category: 'nope' });
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body.availableCategories, Object.keys(DISK));
});

test('a new admin group is added at the end; an imported file missing on disk is served from Storage', async () => {
  admin.data.festival_videos = [{ slot_key: 'eid', media_path: 'home/eid.mp4', media_url: `${S}home/eid.mp4`, media_type: 'video', sort_order: 0 }];
  admin.data.pro_videos[0] = { ...admin.data.pro_videos[0], media_path: 'imported/hair/videos/pro/gone.mp4', media_url: `${S}imported/hair/videos/pro/gone.mp4` };
  const { controller } = fresh();
  const r = await call(controller.getVideosByCategory);
  assert.deepEqual(Object.keys(r.body.data), [...Object.keys(DISK), 'festival_videos']);
  assert.deepEqual(r.body.data.festival_videos, [{ id: 1, url: '/images/_media/home/eid.mp4', title: 'eid' }]);
  assert.equal(r.body.data.pro[0].url, '/images/_media/imported/hair/videos/pro/gone.mp4');
});

test('new uploads redirect to Supabase Storage', async () => {
  admin.data.home_videos = [{ slot_key: 'v', media_path: 'home/v.webp', media_url: `${S}home/v.webp`, media_type: 'video', sort_order: 0 }];
  const { controller, catalog } = fresh();
  await call(controller.getVideosByCategory);
  let redirect;
  await catalog.mediaRedirect({ params: { mediaPath: ['home', 'v.webp'] } }, { set() {}, redirect: (c, to) => { redirect = [c, to]; } }, () => {});
  assert.deepEqual(redirect, [302, `${S}home/v.webp`]);
});

test('admin down: disk response; after a good load, the last good copy is kept', async () => {
  admin = 'down';
  let { controller } = fresh();
  assert.equal(JSON.stringify((await call(controller.getVideosByCategory)).body.data), JSON.stringify(DISK));

  admin = { data: { home_images: [importedSlots().home_images[0]] } };
  ({ controller } = fresh());
  const first = (await call(controller.getVideosByCategory, { category: 'homeimages' })).body;
  assert.equal(first.count, 1);
  const now = Date.now;
  Date.now = () => now() + 60_000;
  admin = 'down';
  try {
    assert.deepEqual((await call(controller.getVideosByCategory, { category: 'homeimages' })).body, first);
  } finally {
    Date.now = now;
  }
});

test('cached for 30 s: one admin call for repeated requests', async () => {
  const { controller } = fresh();
  await Promise.all([call(controller.getVideosByCategory), call(controller.getVideosByCategory, { category: 'pro' })]);
  await call(controller.getVideosByCategory);
  assert.equal(calls.length, 1);
});
