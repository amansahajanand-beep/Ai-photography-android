import Category from './models/Category.js';
import Image from './models/Image.js';
import { CAROUSEL_GROUP_ID, AI_PHOTOGRAPHY_GROUP_ID, AI_PHOTOGRAPHY_HIDDEN_IDS, AI_PHOTOGRAPHY_CAROUSEL_IDS } from './carousel.js';
import path from 'node:path';
import config from './config.js';
import * as cache from './cache.js';
import * as cursor from './utils/cursor.js';
import { HttpError } from './errors.js';
import { mp4DurationCached, formatHMS } from './utils/mp4.js';

const IMAGE_FIELDS =
  'templateId categoryId name previewPath gender costCoins aspectRatio numInputs minPeople prompt negativePrompt styleTitlePrompt styleDescPrompt subTitle beforePath value color description seq' ;

const previewUrl = (path) => `${config.cdnBaseUrl}${path}`;

// Same field names as the source JSON (id, name, preview_url, num_inputs, min_people, ...).
const imageDto = (d) => {
  const o = {
    id: d.templateId,
    name: d.name,
    category: d.categoryId,
    preview_url: previewUrl(d.previewPath),
    num_inputs: d.numInputs,
    min_people: d.minPeople,
    aspect_ratio: d.aspectRatio,
    cost_coins: d.costCoins,
    gender: d.gender,
    prompt: d.prompt,
  };
  if (d.negativePrompt !== undefined) o.negative_prompt = d.negativePrompt; // only some templates have it
  if (d.styleTitlePrompt !== undefined) o.style_title_prompt = d.styleTitlePrompt;
  if (d.styleDescPrompt !== undefined) o.style_desc_prompt = d.styleDescPrompt;
  if (d.beforePath) o.before_image = previewUrl(d.beforePath);
  if (d.value !== undefined) o.value = d.value;
  if (d.color !== undefined) o.color = d.color;
  if (d.description !== undefined) o.description = d.description;
  if (d.subTitle !== undefined) o.subTitle = d.subTitle;
  return o;
};

const categoryDto = (c, { colors = false, children } = {}) => {
  const o = { id: c._id, name: c.name, gender: c.gender, imageCount: c.imageCount };
  if (c.subTitle) o.subTitle = c.subTitle;
  if (c.previewPath) {
    // Top Carousel entries: video (or image) preview and how long to show it
    o.preview_url = previewUrl(c.previewPath);
    o.media_type = mediaType(c.previewPath);
    o.timing = carouselTiming(c);
  }
  if (children) o.children = children;
  if (colors) o.colors = (c.colors || []).map(({ id, name, prompt }) => ({ id, name, prompt }));
  return o;
};

const CATEGORY_FIELDS = '_id name gender subTitle imageCount parent isGroup previewPath timing';
const CATEGORY_DETAIL_FIELDS = `${CATEGORY_FIELDS} colors`;

// AI Photography group: 80s & 90s hidden, the Christmas and Cinematic Top Carousel categories listed (same records, not copies).
// Any other group is returned as stored (the Top Carousel group keeps its promoted order).
// `source` = category rows (Map by id) to take the Top Carousel entries from.
const carouselPicks = async () => new Map((await Category.find({ _id: { $in: AI_PHOTOGRAPHY_CAROUSEL_IDS } }, CATEGORY_FIELDS).lean()).map((c) => [c._id, c]));

function visibleChildren(groupId, kids, source) {
  if (groupId !== AI_PHOTOGRAPHY_GROUP_ID) return childrenOf(groupId, kids);
  const own = kids.filter((k) => !AI_PHOTOGRAPHY_HIDDEN_IDS.includes(k._id));
  const have = new Set(own.map((k) => k._id));
  const added = AI_PHOTOGRAPHY_CAROUSEL_IDS.map((id) => source?.get(id)).filter((k) => k && !have.has(k._id));
  return [...added, ...own]; // Christmas and Cinematic first
}

// the group's imageCount follows the children that are shown
const visibleGroup = (c, children) => (c._id === AI_PHOTOGRAPHY_GROUP_ID ? { ...c, imageCount: children.reduce((n, k) => n + k.imageCount, 0) } : c);

// Top-level list: groups (with their children nested) + standalone categories.
export async function categoriesJson() {
  return cache.wrap(`categories${carouselKey()}`, async () => {
    const rows = await Category.find({}, CATEGORY_FIELDS).sort({ order: 1 }).lean();
    const kids = new Map();
    for (const c of rows) if (c.parent) kids.set(c.parent, [...(kids.get(c.parent) || []), c]);
    const top = rows.filter((c) => !c.parent);
    const byId = new Map(rows.map((c) => [c._id, c]));
    return {
      data: top.map((c) => {
        if (!c.isGroup) return categoryDto(c);
        const children = visibleChildren(c._id, kids.get(c._id) || [], byId);
        return categoryDto(visibleGroup(c, children), { children: children.map((k) => categoryDto(k)) });
      }),
    };
  }, undefined, (b) => b.data.length > 0); // never cache an empty (unseeded) result
}

export async function categoryJson(id) {
  return cache.wrap(`category:${id}${carouselKey()}`, async () => {
    const c = await Category.findById(id, CATEGORY_DETAIL_FIELDS).lean();
    if (!c) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    if (!c.isGroup) return { data: categoryDto(c, { colors: true }) };
    const kids = await Category.find({ parent: id }, CATEGORY_FIELDS).sort({ order: 1 }).lean();
    const ordered = visibleChildren(id, kids, id === AI_PHOTOGRAPHY_GROUP_ID ? await carouselPicks() : undefined);
    if (id !== CAROUSEL_GROUP_ID) return { data: categoryDto(visibleGroup(c, ordered), { children: ordered.map((k) => categoryDto(k)) }) };
    // top_carousel only: every festival also carries its image URLs (the same preview_url values as /api/images, nothing else),
    // in seq order. The category's own images are not repeated here; they stay in /api/images?category=top_carousel.
    const rows = await Image.find({ categoryId: { $in: kids.map((k) => k._id) } }, 'categoryId previewPath').sort({ seq: 1 }).lean();
    const byCategory = new Map();
    for (const r of rows) byCategory.set(r.categoryId, [...(byCategory.get(r.categoryId) || []), previewUrl(r.previewPath)]);
    const withImages = (cat, dto) => ({ ...dto, images: byCategory.get(cat._id) || [] });
    // imageCount = the images this response shows (the festivals'), not the category's own 5 that are not repeated here
    const shown = { ...c, imageCount: kids.reduce((n, k) => n + k.imageCount, 0) };
    return { data: categoryDto(shown, { children: ordered.map((k) => withImages(k, categoryDto(k))) }) };
  });
}

// A group id expands to its children's ids; a plain id maps to itself; unknown -> null.
// Uses the cached category tree, so no extra DB hit on the hot path.
async function resolveCategoryIds(id) {
  const { data } = JSON.parse(await categoriesJson());
  for (const c of data) {
    // a group lists its children and its own images (top_carousel has both; other groups have no images of their own)
    if (c.id === id) return c.children ? [id, ...c.children.map((k) => k.id)] : [id];
    if (c.children?.some((k) => k.id === id)) return [id];
  }
  if (AI_PHOTOGRAPHY_HIDDEN_IDS.includes(id)) return [id]; // hidden from the lists, still fetchable by its own id
  return null;
}

export async function imagesJson({ category, limit, page, cursor: cur }) {
  const ids = category ? await resolveCategoryIds(category) : null;
  if (category && !ids) throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
  return cache.wrap(`images:${category || '_all'}:${limit}:${page || ''}:${cur || ''}`, async () => {
    // Index-backed: (categoryId, seq) for a category or group ($in of a few ids), (canonical, seq) for all.
    const catFilter = ids?.length === 1 ? ids[0] : { $in: ids };
    const base = category ? { categoryId: catFilter } : { canonical: true };
    const totalCount = await Image.countDocuments(base);
    const totalPages = Math.max(Math.ceil(totalCount / limit), 1);
    // `page` (1-based) is the normal way; `cursor` still works for infinite scroll (no page number then).
    const currentPage = cur ? null : page || 1;
    // AI Photography: images follow the category order of the group (Christmas, Cinematic, ...), so seq alone cannot order them.
    // There the cursor carries the number of images already served instead of a seq.
    const byGroupOrder = category === AI_PHOTOGRAPHY_GROUP_ID;
    const skip = byGroupOrder ? (cur ? cursor.decode(cur) : (currentPage - 1) * limit) : cur ? 0 : (currentPage - 1) * limit;
    const filter = cur && !byGroupOrder ? { ...base, seq: { $gt: cursor.decode(cur) } } : base;
    const rows = byGroupOrder
      ? await Image.aggregate([
          { $match: filter },
          { $addFields: { _rank: { $indexOfArray: [ids, '$categoryId'] } } },
          { $sort: { _rank: 1, seq: 1 } },
          { $skip: skip },
          { $limit: limit + 1 },
        ])
      : await Image.find(filter, IMAGE_FIELDS).sort({ seq: 1 }).skip(skip).limit(limit + 1).lean();
    const hasNextPage = rows.length > limit;
    if (hasNextPage) rows.pop();
    return {
      data: rows.map(imageDto),
      pagination: {
        currentPage,
        limit,
        totalCount,
        totalPages,
        hasNextPage,
        hasPrevPage: currentPage ? currentPage > 1 : null,
        nextPage: currentPage && hasNextPage ? currentPage + 1 : null,
        prevPage: currentPage && currentPage > 1 ? currentPage - 1 : null,
      },
      nextCursor: hasNextPage ? cursor.encode(byGroupOrder ? skip + rows.length : rows[rows.length - 1].seq) : null,
      hasNextPage,
    };
  });
}

export async function imageJson(id) {
  return cache.wrap(`image:${id}`, async () => {
    // Top Carousel templates are canonical:false (not in the all-images feed) but can still be fetched by id.
    const d = (await Image.findOne({ templateId: id, canonical: true }, IMAGE_FIELDS).lean()) || (await Image.findOne({ templateId: id }, IMAGE_FIELDS).lean());
    if (!d) throw new HttpError(404, 'IMAGE_NOT_FOUND', 'Image not found');
    return { data: imageDto(d) };
  });
}

// ---- Top Carousel: the festivals of Top Carousel/main.json are child categories of the CAROUSEL_GROUP_ID group ----

const mediaType = (p) => (/\.(mp4|webm|mov|m4v)$/i.test(p) ? 'video' : 'image');

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../public');

// "HH:MM:SS" of the entry. A video in public/ is measured live (cached per file version), so uploading a new video
// changes the timing by itself; otherwise the value stored by the seed is used.
const carouselTiming = (c) => {
  let live;
  if (/\.(mp4|mov|m4v)$/i.test(c.previewPath)) {
    try {
      live = mp4DurationCached(path.join(PUBLIC_DIR, decodeURIComponent(c.previewPath)));
    } catch {}
  }
  return formatHMS(live ?? c.timing);
};

// TOP_CAROUSEL_FIRST: those entries go first (in the listed order), the rest keep the stored order.
// Only the response is reordered; the order saved in the database (admin API) is not touched.
const warned = new Set();
const promote = (rows) => {
  const first = config.carouselFirst;
  if (!first.length) return rows;
  const byId = new Map(rows.map((c) => [c._id, c]));
  const head = [];
  for (const id of first) {
    if (byId.has(id)) head.push(byId.get(id));
    else if (!warned.has(id)) {
      warned.add(id);
      console.warn(`[carousel] TOP_CAROUSEL_FIRST: unknown id "${id}" ignored`);
    }
  }
  return [...head, ...rows.filter((c) => !head.includes(c))];
};

const childrenOf = (groupId, rows) => (groupId === CAROUSEL_GROUP_ID ? promote(rows) : rows);

// Part of the cache key, so servers with different settings never share a payload (empty = same keys as before).
const carouselKey = () => (config.carouselFirst.length ? `:first=${config.carouselFirst.join(',')}` : '');

// ---- admin: order of the carousel entries (stored as Category.order of the group's children) ----

const storedCarouselIds = async () => (await Category.find({ parent: CAROUSEL_GROUP_ID }, '_id').sort({ order: 1, _id: 1 }).lean()).map((c) => c._id);

async function carouselListJson() {
  const rows = promote(await Category.find({ parent: CAROUSEL_GROUP_ID }, CATEGORY_FIELDS).sort({ order: 1, _id: 1 }).lean());
  return JSON.stringify({ data: rows.map((c, i) => ({ ...categoryDto(c), position: i + 1 })) });
}

// Persist a new order (0..n-1) for the given ids, then invalidate every cached payload.
async function saveCarouselOrder(ids) {
  await Category.bulkWrite(ids.map((id, order) => ({ updateOne: { filter: { _id: id, parent: CAROUSEL_GROUP_ID }, update: { $set: { order } } } })));
  await cache.bumpVersion();
}

// Listed ids go first (in the given order); entries that are not listed keep their current relative order after them.
export async function setCarouselOrder(order) {
  const current = await storedCarouselIds();
  const unknown = order.filter((id) => !current.includes(id));
  if (unknown.length) throw new HttpError(404, 'CAROUSEL_ITEM_NOT_FOUND', `Unknown carousel id: ${unknown.join(', ')}`);
  await saveCarouselOrder([...order, ...current.filter((id) => !order.includes(id))]);
  return carouselListJson();
}

// Move one entry to a 1-based position (1 = first); the others shift and keep their relative order.
export async function moveCarouselItem(id, position) {
  const current = await storedCarouselIds();
  if (!current.includes(id)) throw new HttpError(404, 'CAROUSEL_ITEM_NOT_FOUND', 'Carousel item not found');
  if (position > current.length) throw new HttpError(400, 'VALIDATION_ERROR', `position: must be between 1 and ${current.length}`);
  const rest = current.filter((x) => x !== id);
  rest.splice(position - 1, 0, id);
  await saveCarouselOrder(rest);
  return carouselListJson();
}
