/* Import the *_templates.json files. Idempotent: safe to run repeatedly.
 * Usage: node scripts/seed.js [dir-or-file ...]   (default: SEED_DIR) */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import config from '../src/config.js';
import { connectDb, mongoose } from '../src/db.js';
import Category from '../src/models/Category.js';
import Image from '../src/models/Image.js';
import { CAROUSEL_GROUP_ID, CAROUSEL_GROUP_NAME } from '../src/carousel.js';
import * as cache from '../src/cache.js';
import { mp4Duration } from '../src/utils/mp4.js';

// Curated collection files go last so the real category is the canonical home of a template.
const isCollection = (f) => /home_top_row|top_carousel/.test(f);

export function collectFiles(args) {
  const out = [];
  for (const a of args) {
    const p = path.resolve(a);
    if (fs.statSync(p).isDirectory()) {
      for (const f of fs.readdirSync(p)) if (f.endsWith('_templates.json')) out.push(path.join(p, f));
    } else out.push(p);
  }
  return out.sort((a, b) => isCollection(a) - isCollection(b) || a.localeCompare(b));
}

// Beard / Hairstyle / Fun come from the hair-backend image folders (backend/public/hair/images), not from the JSON.
// category id -> where its items are read from (see src/hair/utils/hairApi/imageService.js).
const FOLDER_CATEGORIES = [
  { id: 'ai_beard_styling', name: 'AI Beard Styling', gender: 'male', from: 'Beard' },
  { id: 'hairstyle_men', name: 'Men', gender: 'male', from: 'Home', sub: 'Men_Hairstyles' },
  { id: 'hairstyle_women', name: 'Women', gender: 'female', from: 'Home', sub: 'Women_Hairstyles' },
  { id: 'hairstyle_baby', name: 'Baby', from: 'Home', sub: 'Children_Hairstyles' },
  { id: 'fun_men', name: 'Men', gender: 'male', from: 'Fun', sub: 'Men' },
  { id: 'fun_women', name: 'Women', gender: 'female', from: 'Fun', sub: 'Women' },
  { id: 'fun_baby', name: 'Baby', from: 'Fun', sub: 'Baby' },
];

// Preview images of the JSON categories live in backend/public/Images/<folder>/<template name>.jpg.
const IMAGES_DIR = path.resolve(import.meta.dirname, '../public/Images');
const IMAGE_FOLDERS = {
  '80s_90s': '80s & 90s',
  cartoon_yourself: 'Cartoon',
  linkedin_headshot: 'Linkedin Headshot',
  old_money: 'Old Money',
  top_carousel: 'Top Carousel',
};
const norm = (n) => n.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '');

// template name -> "/Images/<folder>/<file>" (undefined when the folder has no matching file)
// folder may be nested ("Top Carousel/Diwali"); every segment is URL-encoded separately.
function folderResolver(folder) {
  const dir = folder && path.join(IMAGES_DIR, folder);
  if (!dir || !fs.existsSync(dir)) return () => undefined;
  const files = new Map(fs.readdirSync(dir).map((f) => [norm(f), f]));
  const urlFolder = folder.split('/').map(encodeURIComponent).join('/');
  return (name) => {
    const f = files.get(norm(name));
    return f && `/Images/${urlFolder}/${encodeURIComponent(f)}`;
  };
}
const imageResolver = (categoryId) => folderResolver(IMAGE_FOLDERS[categoryId]);

const hairPath = (p) => (p ? `/hair${p}` : undefined); // hair app is mounted under /hair

function loadFolderData() {
  const { getImagesFromFolders } = createRequire(import.meta.url)('../src/hair/utils/hairApi/imageService.js');
  const folders = getImagesFromFolders();
  const colors = (folders.Home || [])
    .filter((i) => i.subCategory === 'Haircolor')
    .map((i) => ({ id: i.value, name: i.title, prompt: '' }));
  return { folders, colors };
}

function folderItems(def, folders) {
  const rows = folders[def.from] || [];
  return (def.sub ? rows.filter((i) => i.subCategory === def.sub) : rows).filter((i) => i.value !== 'common_image'); // common_image = Beard "before" photo
}

// JSON template -> the fields that are the same in Image templates and Top Carousel templates
function templateFields(t, json) {
  return {
    name: t.name,
    gender: t.gender,
    costCoins: t.cost_coins,
    aspectRatio: t.aspect_ratio || json.global?.output?.default_aspect_ratio,
    numInputs: t.num_inputs,
    minPeople: t.min_people,
    prompt: t.prompt,
    negativePrompt: t.negative_prompt,
    styleTitlePrompt: t.style_title_prompt,
    styleDescPrompt: t.style_desc_prompt,
    subTitle: t.subTitle,
  };
}

// "https://YOUR-CDN/templates/x.jpg" -> "/templates/x.jpg"
function toPath(u) {
  try {
    const url = new URL(u);
    return url.pathname + url.search;
  } catch {
    return u.startsWith('/') ? u : `/${u}`;
  }
}

// ---- Top Carousel: <carouselDir>/main.json lists the entries, <id>_templates.json holds the templates of each ----
const CAROUSEL_IMAGES = 'Top Carousel'; // backend/public/Images/Top Carousel/<entry name>/<template name>.jpg
const PUBLIC_DIR = path.resolve(import.meta.dirname, '../public');

// Folder under Images/Top Carousel that belongs to an entry (matched by name or id, nothing is hard-coded).
function carouselFolder(entry) {
  const base = path.join(IMAGES_DIR, CAROUSEL_IMAGES);
  if (!fs.existsSync(base)) return undefined;
  const dir = fs.readdirSync(base, { withFileTypes: true }).find((d) => d.isDirectory() && [norm(entry.name), norm(entry.id)].includes(norm(d.name)));
  return dir && `${CAROUSEL_IMAGES}/${dir.name}`;
}

const CAROUSEL_IMAGE_SECONDS = 3; // display time of an entry whose preview is an image (videos use their own duration)
const isVideo = (p) => /\.(mp4|mov|m4v)$/i.test(p);

// "timing" in seconds (stored as a fallback; the API re-reads the video file, see services.js): the video's duration, else the image default.
function carouselTiming(entry, previewPath) {
  if (isVideo(previewPath)) {
    const d = mp4Duration(path.join(PUBLIC_DIR, decodeURIComponent(previewPath)));
    if (d) return d;
    console.warn(`[carousel] ${entry.id}: could not read the video duration, using ${CAROUSEL_IMAGE_SECONDS}s`);
  }
  return CAROUSEL_IMAGE_SECONDS;
}

const mediaExists = (p) => fs.existsSync(path.join(PUBLIC_DIR, decodeURIComponent(p)));

export function buildCarousel(dir = config.carouselDir) {
  const mainFile = path.resolve(dir, 'main.json');
  if (!fs.existsSync(mainFile)) return [];
  const entries = JSON.parse(fs.readFileSync(mainFile, 'utf8')).data || [];
  const seen = new Set();
  return entries.map((m) => {
    if (!m.id || !m.name || !m.preview_url) throw new Error(`main.json: entry needs id, name and preview_url (${JSON.stringify(m)})`);
    if (seen.has(m.id)) throw new Error(`main.json: duplicate id "${m.id}"`);
    seen.add(m.id);
    const tFile = path.resolve(dir, `${m.id}_templates.json`);
    const json = fs.existsSync(tFile) ? JSON.parse(fs.readFileSync(tFile, 'utf8')) : { categories: [] };
    const cat = (json.categories || []).find((c) => c.id === m.id);
    const imageFor = folderResolver(carouselFolder(m));
    const ids = new Set();
    const templates = (cat?.templates || []).map((t) => {
      if (ids.has(t.id)) throw new Error(`${m.id}: duplicate template id "${t.id}"`);
      ids.add(t.id);
      return { ...templateFields(t, json), templateId: t.id, previewPath: imageFor(t.name) || toPath(t.preview_url) };
    });
    const previewPath = toPath(m.preview_url);
    for (const p of [previewPath, ...templates.map((t) => t.previewPath)]) {
      if (!mediaExists(p)) console.warn(`[carousel] ${m.id}: media file not found in public/: ${p}`);
    }
    return { _id: m.id, name: m.name, subTitle: m.subTitle, previewPath, timing: carouselTiming(m, previewPath), templates };
  });
}

// Grouping (e.g. Hairstyle -> Men/Women/Baby) is not in the JSON; it lives in config/categories.json.
const GROUPS_FILE = path.resolve(import.meta.dirname, '../config/categories.json');
const loadGroups = () => (fs.existsSync(GROUPS_FILE) ? JSON.parse(fs.readFileSync(GROUPS_FILE, 'utf8')).groups || [] : []);

function applyGroups(categories, groups) {
  const byId = new Map(categories.map((c) => [c._id, c]));
  for (const g of groups) {
    const children = g.children.map((ch) => {
      let c = byId.get(ch.id);
      if (!c) {
        // listed in config but absent from the JSON (e.g. baby): created empty, no invented images
        c = { _id: ch.id, name: ch.name, colors: [], imageCount: 0, order: 1e6 };
        categories.push(c);
        byId.set(c._id, c);
      }
      c.name = ch.name || c.name;
      if (ch.subTitle) c.subTitle = ch.subTitle;
      c.parent = g.id;
      return c;
    });
    const firstOrder = Math.min(...children.map((c) => c.order));
    categories.push({
      _id: g.id,
      name: g.name,
      colors: [],
      isGroup: true,
      imageCount: children.reduce((n, c) => n + c.imageCount, 0),
      order: firstOrder - 0.5,
    });
    // keep children right after their group, in config order
    children.forEach((c, i) => (c.order = firstOrder + i * 0.01));
  }
  categories.sort((a, b) => a.order - b.order);
  categories.forEach((c, i) => (c.order = i));
}

export function build(files, groups = loadGroups(), folderData = loadFolderData(), carousel = buildCarousel()) {
  const categories = [];
  const images = [];
  const seen = new Set();
  let seq = 0;
  const { folders, colors: folderColors } = folderData;
  const folderIds = new Set(FOLDER_CATEGORIES.map((d) => d.id));

  const addFolderCategory = (def, jsonColors) => {
    const cat = { _id: def.id, name: def.name, gender: def.gender, colors: def.id.startsWith('hairstyle') ? jsonColors || folderColors : [], imageCount: 0, order: categories.length };
    categories.push(cat);
    for (const i of folderItems(def, folders)) {
      const after = i.afterImage || i.image;
      cat.imageCount++;
      images.push({
        templateId: `${def.id}_${i.value ? `${i.value}_` : ""}${i._id}`.replace(/[^A-Za-z0-9_-]+/g, '_'),
        categoryId: def.id,
        name: i.title,
        previewPath: hairPath(after),
        beforePath: hairPath(i.beforeImage),
        value: i.value || i.hairstyle, // Fun items have no `value`: their hairstyle name is the generate value
        color: def.from === 'Fun' ? i.hairColor : undefined,
        description: i.description,
        gender: def.gender,
        costCoins: i.cost_coins,
        seq: ++seq,
        canonical: true,
      });
    }
  };

  for (const file of files) {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const c of json.categories || []) {
      const folderDef = FOLDER_CATEGORIES.find((d) => d.id === c.id);
      if (folderDef) {
        // the JSON entry is replaced by the hair-backend folder data (keeps its position and colour options)
        addFolderCategory(folderDef, c.colors?.length ? c.colors : undefined);
        continue;
      }
      const imageFor = imageResolver(c.id);
      const catIdx = categories.length;
      const cat = { _id: c.id, name: c.name, gender: c.gender, colors: c.colors || [], imageCount: 0, order: catIdx };
      categories.push(cat);
      for (const t of c.templates || []) {
        const canonical = !seen.has(t.id);
        seen.add(t.id);
        cat.imageCount++;
        images.push({
          templateId: t.id,
          categoryId: c.id,
          previewPath: imageFor(t.name) || toPath(t.preview_url),
          ...templateFields(t, json),
          seq: ++seq,
          canonical,
        });
      }
    }
  }
  // folder categories that have no JSON entry (e.g. hairstyle_baby, fun_*)
  for (const def of FOLDER_CATEGORIES) if (!categories.some((c) => c._id === def.id)) addFolderCategory(def);
  applyGroups(categories, groups);

  // Top Carousel: a child category per entry of main.json (video preview + timing on the child) under the existing
  // top_carousel category, which keeps its own images and position. Children are appended after everything else, so
  // every existing image keeps its seq. Their templates are canonical:false: listed under their own category, never in the all-images feed.
  if (carousel.length) {
    for (const m of carousel) if (categories.some((c) => c._id === m._id)) throw new Error(`main.json: id "${m._id}" clashes with an existing category`);
    let group = categories.find((c) => c._id === CAROUSEL_GROUP_ID);
    if (!group) {
      group = { _id: CAROUSEL_GROUP_ID, name: CAROUSEL_GROUP_NAME, colors: [], imageCount: 0, order: categories.length };
      categories.push(group);
    }
    group.isGroup = true;
    group.imageCount += carousel.reduce((n, m) => n + m.templates.length, 0);
    carousel.forEach((m, i) => {
      categories.push({
        _id: m._id,
        name: m.name,
        subTitle: m.subTitle,
        colors: [],
        imageCount: m.templates.length,
        parent: CAROUSEL_GROUP_ID,
        previewPath: m.previewPath,
        timing: m.timing,
        order: i, // position inside the group (changed through the admin API, kept by seed())
      });
      for (const t of m.templates) images.push({ ...t, categoryId: m._id, seq: ++seq, canonical: false });
    });
  }
  return { categories, images };
}

export async function seed(files) {
  const { categories, images } = build(files);
  // Keep the order of the carousel entries that was set through the admin API; new entries go to the end.
  const prevOrder = new Map((await Category.find({ parent: CAROUSEL_GROUP_ID }, '_id order').lean()).map((c) => [c._id, c.order]));
  if (prevOrder.size) {
    let next = Math.max(...prevOrder.values()) + 1;
    for (const c of categories) if (c.parent === CAROUSEL_GROUP_ID) c.order = prevOrder.has(c._id) ? prevOrder.get(c._id) : next++;
  }
  await Image.syncIndexes();
  await Category.syncIndexes();
  await Category.bulkWrite(
    categories.map((c) => ({ replaceOne: { filter: { _id: c._id }, replacement: c, upsert: true } })),
    { ordered: false }
  );
  const res = await Image.bulkWrite(
    images.map((i) => ({ updateOne: { filter: { categoryId: i.categoryId, templateId: i.templateId }, update: { $set: i }, upsert: true } })),
    { ordered: false }
  );
  // Remove categories/images that are no longer in the JSON (e.g. the old single "ai_photography" list).
  const removedCategories = (await Category.deleteMany({ _id: { $nin: categories.map((c) => c._id) } })).deletedCount;
  const keep = new Set(images.map((i) => `${i.categoryId}\u0000${i.templateId}`));
  const stale = (await Image.find({}, '_id categoryId templateId').lean()).filter((d) => !keep.has(`${d.categoryId}\u0000${d.templateId}`));
  const removedImages = stale.length ? (await Image.deleteMany({ _id: { $in: stale.map((d) => d._id) } })).deletedCount : 0;
  await cache.bumpVersion();
  return {
    categories: categories.length,
    images: images.length,
    inserted: res.upsertedCount,
    updated: res.modifiedCount,
    removedCategories,
    removedImages,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    const files = collectFiles(process.argv.length > 2 ? process.argv.slice(2) : [config.seedDir]);
    if (!files.length) throw new Error('No *_templates.json files found');
    await connectDb();
    cache.init();
    console.log('Files:', files.map((f) => path.basename(f)).join(', '));
    console.log(await seed(files));
    console.log(`DB "${mongoose.connection.name}" now has ${await Category.countDocuments()} categories, ${await Image.countDocuments()} images`);
    await cache.close();
    await mongoose.disconnect();
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
