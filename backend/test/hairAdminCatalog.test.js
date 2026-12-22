// Hair section (Beard / Fun / Hairstyle) read from the admin panel's /api/v1, with a mocked admin (no network, no DB).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MODULE = '../src/hair/utils/hairApi/adminCatalog.js';
const S = 'https://abc123.supabase.co/storage/v1/object/public/media/';

const fresh = () => {
  delete require.cache[require.resolve(MODULE)];
  return require(MODULE);
};

const tpl = (o) => ({ num_inputs: 1, min_people: 1, aspect_ratio: '9:16', cost_coins: 10, ...o });
let admin; // category slug -> items; "categories" -> list
let calls;
const realFetch = globalThis.fetch;

beforeEach(() => {
  process.env.CATALOG_SOURCE_URL = 'https://admin.test/api/v1';
  process.env.CATALOG_SOURCE_KEY = 'k';
  calls = [];
  admin = {
    categories: [
      { id: 'ai_beard_styling', name: 'AI Beard Styling', imageCount: 1 },
      { id: 'fun', name: 'Fun', children: [{ id: 'fun_men', name: 'Men' }, { id: 'fun_teens', name: 'Teens' }] },
      { id: 'hairstyle', name: 'Hairstyle', children: [{ id: 'hairstyle_men', name: 'Men' }, { id: 'hairstyle_baby', name: 'Baby' }] },
    ],
    ai_beard_styling: [tpl({ id: 'b1', name: 'Goatee', value: 'Goatee', description: 'Simple chin beard', preview_url: `${S}hair/Beard/Goatee.jpg`, before_image: `${S}hair/Beard/common_image.jpg` })],
    fun_men: [tpl({ id: 'f1', name: 'Pink Spiky', value: 'Spiky', color: 'pink', preview_url: `${S}fun/Spiky.png`, before_image: `${S}fun/before.png` })],
    fun_teens: [tpl({ id: 'f2', name: 'Blue Bob', value: 'Bob', color: 'blue', preview_url: `${S}fun/Bob.png` })],
    hairstyle_men: [tpl({ id: 'h1', name: 'Afro', value: 'Afro', preview_url: `${S}home/Afro.png` })],
    hairstyle_baby: [tpl({ id: 'h2', name: 'Baby Bun', value: 'ManBun', preview_url: `${S}home/Bun.png` })],
  };
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers });
    if (admin === 'down') throw new Error('connect ECONNREFUSED');
    const path = String(url).replace('https://admin.test/api/v1', '');
    if (path === '/categories') return Response.json({ data: admin.categories });
    const m = /^\/categories\/([^/]+)\/items/.exec(path);
    if (!m || !admin[m[1]]) return Response.json({ error: { code: 'CATEGORY_NOT_FOUND' } }, { status: 404 });
    return Response.json({ data: admin[m[1]], hasNextPage: false });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.CATALOG_SOURCE_URL;
  delete process.env.CATALOG_SOURCE_KEY;
});

test('CATALOG_BASE_URL (base address) + CATALOG_API_KEY work as well', async () => {
  delete process.env.CATALOG_SOURCE_URL;
  delete process.env.CATALOG_SOURCE_KEY;
  process.env.CATALOG_BASE_URL = 'https://admin.test/';
  process.env.CATALOG_API_KEY = 'k';
  try {
    const { getAdminImages } = fresh();
    assert.equal((await getAdminImages()).Beard.length, 1);
    assert.ok(calls.every((c) => c.url.startsWith('https://admin.test/api/v1/') && c.headers['x-api-key'] === 'k'));
  } finally {
    delete process.env.CATALOG_BASE_URL;
    delete process.env.CATALOG_API_KEY;
  }
});

test('disabled without CATALOG_SOURCE_URL/KEY: null, admin not called', async () => {
  delete process.env.CATALOG_SOURCE_KEY;
  delete process.env.CATALOG_API_KEY;
  const { getAdminImages } = fresh();
  assert.equal(await getAdminImages(), null);
  assert.equal(calls.length, 0);
});

test('builds the legacy Beard / Fun / Home shapes with relative media paths', async () => {
  const { getAdminImages } = fresh();
  const store = await getAdminImages('android');
  assert.deepEqual(store.Beard, [{
    _id: 1, title: 'Goatee', description: 'Simple chin beard',
    beforeImage: '/images/_media/hair/Beard/common_image.jpg', afterImage: '/images/_media/hair/Beard/Goatee.jpg',
    value: 'Goatee', category: 'Beard', categoryId: 'beard', cost_coins: 10, template_id: 'b1',
  }]);
  assert.deepEqual(store.Fun[0], {
    _id: 2, title: 'Pink Spiky', description: 'Fun Pink Spiky', image: '/images/_media/fun/Spiky.png',
    beforeImage: '/images/_media/fun/before.png', afterImage: '/images/_media/fun/Spiky.png',
    value: 'Spiky', hairstyle: 'Spiky', hairColor: 'pink', category: 'Men', subCategory: 'Men', categoryId: 'men', cost_coins: 10, template_id: 'f1',
  });
  assert.equal(store.Fun[1].subCategory, 'Teens', 'a new admin sub-category becomes a new subcategory');
  assert.equal(store.Fun[1].beforeImage, null);
  assert.deepEqual(store.Home.map((i) => [i.subCategory, i.folderCategory, i.value]), [['Men_Hairstyles', 'Male', 'Afro'], ['Children_Hairstyles', 'Baby', 'ManBun']]);
  assert.ok(calls.every((c) => c.headers['x-api-key'] === 'k' && c.headers['x-platform'] === 'android'));
});

test('a category hidden in the admin is empty, not replaced by the disk copy', async () => {
  admin.categories = admin.categories.filter((c) => c.id !== 'ai_beard_styling');
  const { getAdminImages, mergeWithDisk } = fresh();
  const merged = mergeWithDisk(await getAdminImages(), { Beard: [{ title: 'disk' }], BeardPng: [{ title: 'x' }], Home: [{ subCategory: 'Haircolor', title: 'Black' }] });
  assert.deepEqual(merged.Beard, []);
  assert.deepEqual(merged.BeardPng, [{ title: 'x' }], 'folders the admin does not manage stay');
  assert.deepEqual(merged.Home.at(-1), { subCategory: 'Haircolor', title: 'Black' }, 'hair colour swatches stay from disk');
});

test('admin down: null (disk is used); later failures keep serving the last good copy', async () => {
  let m = fresh();
  admin = 'down';
  assert.equal(await m.getAdminImages(), null);
  assert.deepEqual(m.mergeWithDisk(null, { Beard: [1] }), { Beard: [1] });

  // successful load, then the cache expires and the admin fails
  m = fresh();
  admin = { categories: [{ id: 'ai_beard_styling', name: 'B' }], ai_beard_styling: [tpl({ id: 'b', name: 'B', value: 'B' })] };
  const first = await m.getAdminImages();
  assert.equal(first.Beard.length, 1);
  const now = Date.now;
  Date.now = () => now() + 60_000;
  globalThis.fetch = async () => { throw new Error('down'); };
  try {
    assert.equal(await m.getAdminImages(), first);
  } finally {
    Date.now = now;
  }
});

test('/images/_media redirects only to the Supabase Storage origin learned from the admin', async () => {
  const { getAdminImages, mediaRedirect } = fresh();
  await getAdminImages();
  let redirect; let nextCalled = false;
  const res = { set() {}, redirect: (code, to) => { redirect = [code, to]; } };
  await mediaRedirect({ params: { mediaPath: ['fun', 'Pink Spiky.png'] } }, res, () => { nextCalled = true; });
  assert.deepEqual(redirect, [302, `${S}fun/Pink%20Spiky.png`]);
  await mediaRedirect({ params: { mediaPath: ['..', 'x'] } }, res, () => { nextCalled = true; });
  assert.ok(nextCalled, 'dot-dot segments are not redirected');
});

test('templateCostFor: the template price wins, by template_id or by the style name', async () => {
  admin.fun_men = [tpl({ id: 'f1', name: 'Pink Spiky', value: 'Spiky', cost_coins: 25 })];
  const { templateCostFor } = fresh();
  assert.equal(await templateCostFor({ template_id: 'f1' }), 25);
  assert.equal(await templateCostFor({ hair_style: 'Spiky' }), 25);
  assert.equal(await templateCostFor({ beard_style: 'goatee' }), 10);
  assert.equal(await templateCostFor({ template_id: 'nope' }), null, 'unknown id -> feature price');
  assert.equal(await templateCostFor({ hair_style: 'Unknown' }), null);
});

test('templateCostFor: cartoon `type` matches only a template whose value is that AILab type', async () => {
  admin.fun_men = [tpl({ id: 'f9', name: 'anime', value: 'Spiky', cost_coins: 99 })]; // a non-cartoon template named "anime"
  admin.fun_teens = [tpl({ id: 'anime', name: 'Anime Style', value: 'anime', cost_coins: 12 })];
  const { templateCostFor } = fresh();
  assert.equal(await templateCostFor({ type: 'anime' }), 12);
  assert.equal(await templateCostFor({ type: 'artstyle' }), null, 'no template for it -> feature price');
});

test('templateCostFor: AI photography matches the style_title prompt the app sends', async () => {
  admin.fun_men = [tpl({ id: 'pp', name: 'Pink Princess', value: 'x', style_title_prompt: 'Create a dreamy full-length fairy-princess portrait', cost_coins: 15 })];
  const { templateCostFor } = fresh();
  assert.equal(await templateCostFor({ style_title: '  Create a dreamy full-length fairy-princess portrait ' }), 15);
  assert.equal(await templateCostFor({ style_title: 'Some other prompt' }), null);
});
