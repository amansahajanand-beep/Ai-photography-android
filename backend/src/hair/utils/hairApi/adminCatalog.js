// Hair section (Hairstyle / Beard / Fun) served from the admin panel's catalog API (/api/v1), in the same JSON
// shapes the disk scan in imageService.js builds, so the app needs no update.
//
// Enabled with the same settings as /api/categories: CATALOG_SOURCE_URL (or CATALOG_BASE_URL) and
// CATALOG_SOURCE_KEY (or CATALOG_API_KEY). The URL may be the admin's base address or its /api/v1.
// Returns null when disabled or when the admin panel cannot be reached and nothing was cached yet:
// the caller then falls back to the images on disk.
//
// Media: the admin returns full Supabase Storage URLs. The legacy API returns paths relative to /hair
// ("/images/Beard/x.jpg"), so admin media is returned as "/images/_media/<storage path>" and that route
// redirects to Storage (see mediaRedirect below).

const num = (v, d) => (v === undefined || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
const TTL_MS = () => num(process.env.CATALOG_CACHE_SECONDS, 30) * 1000;
const TIMEOUT_MS = () => num(process.env.CATALOG_TIMEOUT_MS, 8000);
const MEDIA_PREFIX = "/images/_media/";
const STORAGE_RE = /^(https:\/\/[a-z0-9-]+\.supabase\.co)\/storage\/v1\/object\/public\/media\/(.+)$/i;

// Admin category slugs -> legacy store keys
const BEARD_SLUG = "ai_beard_styling";
const FUN_SLUG = "fun";
const HAIRSTYLE_SLUG = "hairstyle";
const HOME_SUBCATEGORY = { men: ["Men_Hairstyles", "Male"], women: ["Women_Hairstyles", "Women"], baby: ["Children_Hairstyles", "Baby"] };

let mediaOrigin = null; // Supabase origin learned from the admin responses; the only host /images/_media redirects to
const cache = new Map(); // platform -> { at, data }
const inflight = new Map(); // platform -> Promise

const source = () => {
  const base = (process.env.CATALOG_SOURCE_URL || process.env.CATALOG_BASE_URL || "").trim().replace(/\/+$/, "");
  const url = !base || /\/api\/v1$/.test(base) ? base : `${base}/api/v1`;
  const key = process.env.CATALOG_SOURCE_KEY || process.env.CATALOG_API_KEY || "";
  return url && key ? { url, key } : null;
};

async function get(src, path, platform) {
  const headers = { "x-api-key": src.key, accept: "application/json" };
  if (platform) headers["x-platform"] = platform;
  const r = await fetch(src.url + path, { headers, signal: AbortSignal.timeout(TIMEOUT_MS()) });
  if (!r.ok) throw new Error(`${path} -> HTTP ${r.status}`);
  return r.json();
}

async function items(src, slug, platform) {
  const out = [];
  for (let page = 1; page <= 100; page++) {
    const j = await get(src, `/categories/${encodeURIComponent(slug)}/items?page=${page}&limit=50`, platform);
    out.push(...(j.data || []));
    if (!j.hasNextPage) break;
  }
  return out;
}

// Full admin URL -> path relative to /hair, like the disk scan returns.
function media(url) {
  if (!url) return null;
  const m = STORAGE_RE.exec(url);
  if (m) {
    mediaOrigin = mediaOrigin || m[1].toLowerCase();
    if (m[1].toLowerCase() === mediaOrigin) return MEDIA_PREFIX + m[2];
  }
  const legacy = /^https?:\/\/[^/]+\/hair(\/images\/.+)$/i.exec(url); // legacy media still on this server
  return legacy ? legacy[1] : url;
}

const beardItem = (t) => ({
  title: t.name,
  description: t.description || `Beard style ${t.name}`,
  beforeImage: media(t.before_image),
  afterImage: media(t.preview_url),
  value: t.value || t.name,
  category: "Beard",
  categoryId: "beard",
  cost_coins: t.cost_coins,
});

const funItem = (t, sub) => {
  const image = media(t.preview_url);
  return {
    title: t.name,
    description: t.description || `Fun ${t.name}`,
    image,
    beforeImage: media(t.before_image),
    afterImage: image,
    value: t.value || t.name,
    hairstyle: t.value || t.name,
    hairColor: t.color || null,
    category: sub,
    subCategory: sub,
    categoryId: sub.toLowerCase(),
    cost_coins: t.cost_coins,
  };
};

const homeItem = (t, sub, folder) => ({
  title: t.name,
  image: media(t.preview_url),
  value: t.value || t.name,
  category: sub,
  subCategory: sub,
  folderCategory: folder,
  categoryId: sub.toLowerCase(),
  hairstyle: t.name,
  cost_coins: t.cost_coins,
});

// Sub-category label for a child category: "Men", "Women", "Baby" keep their legacy keys; new ones use their name.
const funLabel = (c) => (c.name || c.id).trim().replace(/\s+/g, "_");
const homeLabel = (c) => {
  const key = (c.name || "").trim().toLowerCase();
  if (HOME_SUBCATEGORY[key]) return HOME_SUBCATEGORY[key];
  const label = `${(c.name || c.id).trim().replace(/\s+/g, "_")}_Hairstyles`;
  return [label, c.name || c.id];
};

async function build(src, platform) {
  const { data: cats } = await get(src, "/categories", platform);
  const bySlug = new Map(cats.map((c) => [c.id, c]));
  // Every key the admin manages is always set: a hidden/unpublished category means an empty list, not the disk copy.
  const store = { Beard: [], Fun: [], Home: [] };
  let seq = 0;
  const withId = (o) => ({ _id: ++seq, ...o });

  const beard = bySlug.get(BEARD_SLUG);
  if (beard) {
    const slugs = beard.children?.length ? beard.children.map((k) => k.id) : [beard.id];
    for (const s of slugs) store.Beard.push(...(await items(src, s, platform)).map((t) => withId(beardItem(t))));
  }

  const fun = bySlug.get(FUN_SLUG);
  if (fun) {
    for (const child of fun.children || []) {
      const sub = funLabel(child);
      store.Fun.push(...(await items(src, child.id, platform)).map((t) => withId(funItem(t, sub))));
    }
  }

  const hair = bySlug.get(HAIRSTYLE_SLUG);
  if (hair) {
    for (const child of hair.children || []) {
      const [sub, folder] = homeLabel(child);
      store.Home.push(...(await items(src, child.id, platform)).map((t) => withId(homeItem(t, sub, folder))));
    }
  }
  return store;
}

/**
 * Admin-managed hair catalog for one platform ("android" | "ios" | ""), or null to use the disk scan.
 * Cached for 30 s; if a refresh fails, the last good copy keeps being served.
 */
async function getAdminImages(platform = "") {
  const src = source();
  if (!src) return null;
  const hit = cache.get(platform);
  if (hit && Date.now() - hit.at < TTL_MS()) return hit.data;
  if (!inflight.has(platform)) {
    inflight.set(
      platform,
      build(src, platform)
        .then((data) => {
          cache.set(platform, { at: Date.now(), data });
          return data;
        })
        .catch((e) => {
          console.error("Admin hair catalog unavailable:", e.message);
          return hit ? hit.data : null;
        })
        .finally(() => inflight.delete(platform))
    );
  }
  return inflight.get(platform);
}

// Admin data for the store keys it manages; the other disk folders (and Haircolor, which has no admin images) stay as scanned.
function mergeWithDisk(admin, disk) {
  if (!admin) return disk;
  const out = { ...disk, ...admin };
  if (admin.Home && disk.Home) {
    out.Home = [...admin.Home, ...disk.Home.filter((i) => i.subCategory === "Haircolor")];
  }
  return out;
}

// GET /images/_media/<storage path> -> 302 to the admin's Supabase Storage object.
async function mediaRedirect(req, res, next) {
  if (!mediaOrigin) await getAdminImages(""); // right after a restart: learn the Storage origin first
  if (!mediaOrigin) return next();
  const raw = req.params.mediaPath;
  const rest = Array.isArray(raw) ? raw.map(encodeURIComponent).join("/") : String(raw || "");
  if (!rest || rest.split("/").some((s) => s === ".." || s === "")) return next();
  res.set("Cache-Control", "public, max-age=86400");
  res.redirect(302, `${mediaOrigin}/storage/v1/object/public/media/${rest}`);
}

module.exports = { getAdminImages, mergeWithDisk, mediaRedirect, source, get, media };
