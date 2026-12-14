// Home / Intro / Premium / Get-coins / Pro media (/hair/api/videos) served from the admin panel's home-screen
// content (GET /api/v1/home), in the same JSON shape the folder scan in videoService.js builds, so the app needs
// no update. Same settings, cache and fallback as adminCatalog.js: if the admin panel is not configured or cannot
// be reached (and nothing is cached yet), the folders on disk are served as before.

const fs = require("fs");
const path = require("path");
const { source, get, media } = require("./adminCatalog");
const { PUBLIC_DIR } = require("../../config/paths");

const num = (v, d) => (v === undefined || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
const TTL_MS = () => num(process.env.CATALOG_CACHE_SECONDS, 30) * 1000;

// Admin group -> app group key (and the folder it was imported from, which sets the key order the app gets).
const GROUPS = {
  get_coins_videos: { key: "get_coins", folder: "get_coins" },
  home_images: { key: "HomeImages", folder: "homeImages" },
  home_videos: { key: "HomeVideo", folder: "homeVideo" },
  intro_images: { key: "IntroImages", folder: "introImages" },
  intro_videos: { key: "IntroVideo", folder: "introVideo" },
  premium_videos: { key: "PremiumVideo", folder: "premiumVideo" },
  pro_videos: { key: "pro", folder: "pro" },
};
const WITH_TEXT = new Set(["HomeImages", "IntroImages"]); // groups whose items carry header + description
const IMPORTED = "imported/hair/videos/"; // files copied from this server's videos folder into Storage

let cache = null; // { at, data }
let inflight = null;

// Imported files keep exactly the URL they had (served from disk) while the file is still there;
// anything uploaded in the admin is served through /images/_media (redirect to Storage).
function itemUrl(slot) {
  const p = slot.media_path || "";
  if (p.startsWith(IMPORTED)) {
    const rel = p.slice(IMPORTED.length);
    const parts = rel.split("/");
    if (!parts.includes("..") && fs.existsSync(path.join(PUBLIC_DIR, "videos", ...parts))) {
      return "/" + ["videos", ...parts].map(encodeURIComponent).join("/");
    }
  }
  if (p.startsWith("/")) return p; // legacy path already relative to this server
  return media(slot.media_url);
}

function toGroups(data) {
  const out = {};
  for (const [groupKey, def] of Object.entries(GROUPS)) out[def.key] = mapSlots(data[groupKey] || [], def.key);
  for (const [groupKey, slots] of Object.entries(data)) if (!GROUPS[groupKey]) out[groupKey] = mapSlots(slots, groupKey);
  return out;
}

function mapSlots(slots, key) {
  return slots
    .map((s) => ({ s, url: itemUrl(s) }))
    .filter((x) => x.url)
    .map(({ s, url }, i) => {
      const item = { id: i + 1, url, title: s.slot_key };
      if (WITH_TEXT.has(key)) {
        item.header = s.title || "";
        item.description = s.description || "";
      }
      return item;
    });
}

/** Admin-managed groups ({ HomeImages: [...], ... }), or null to use the folders on disk. Cached for 30 s. */
async function getAdminVideos() {
  const src = source();
  if (!src) return null;
  if (cache && Date.now() - cache.at < TTL_MS()) return cache.data;
  if (!inflight) {
    const stale = cache;
    inflight = get(src, "/home", "")
      .then((j) => {
        const data = toGroups((j && j.data) || {});
        cache = { at: Date.now(), data };
        return data;
      })
      .catch((e) => {
        console.error("Admin home content unavailable:", e.message);
        return stale ? stale.data : null;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

// Admin groups replace the disk folders they come from; folders the admin does not manage stay as scanned.
// Key order stays as the disk scan returns it (folder name order), new admin groups are added at the end.
function mergeVideos(admin, disk) {
  if (!admin) return disk;
  const out = {};
  const folderOf = new Map(Object.values(GROUPS).map((g) => [g.key, g.folder]));
  const keys = [...new Set([...Object.keys(disk), ...Object.values(GROUPS).map((g) => g.key)])].sort((a, b) =>
    (folderOf.get(a) || a).localeCompare(folderOf.get(b) || b)
  );
  for (const k of keys) out[k] = k in admin ? admin[k] : disk[k];
  for (const k of Object.keys(admin)) if (!(k in out)) out[k] = admin[k];
  return out;
}

module.exports = { getAdminVideos, mergeVideos, _reset: () => { cache = null; inflight = null; } };
