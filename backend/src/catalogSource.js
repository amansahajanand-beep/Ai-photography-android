import config from './config.js';

// Admin-managed catalog: reads the admin panel's /api/v1 (same JSON shapes as this backend's /api) so categories and
// templates added in the admin panel reach the app with no app update.
//
//  - 200 answers are cached in memory for CATALOG_CACHE_SECONDS (default 30) per path + query + platform.
//  - 400 / 404 from the admin are real answers (bad request, deleted or unpublished content) and are passed on.
//  - Anything else (timeout, network error, 401/403 bad key, 5xx, non-JSON) is an outage: the last good copy is served,
//    or, if there is none, null is returned and the caller answers from the local MongoDB catalog as before.
// The API key is only sent in the x-api-key header; it is never logged or returned.

const MAX_ENTRIES = 500;
const cache = new Map(); // key -> { at, status, body }
const inflight = new Map(); // key -> Promise
let lastLog = 0;

export const catalogSourceEnabled = () => Boolean(config.catalogSourceUrl && config.catalogSourceKey);

export const platformOf = (req) => {
  const p = String(req.get('x-platform') || req.query.platform || '').toLowerCase();
  return p === 'android' || p === 'ios' ? p : '';
};

const logOutage = (path, reason) => {
  if (Date.now() - lastLog < 60_000) return; // at most once a minute
  lastLog = Date.now();
  console.error(`Catalog source unavailable (${path}): ${reason}. Serving cached or local catalog.`);
};

function remember(key, entry) {
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value); // drop the oldest
}

async function load(path, query, platform) {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]));
  const headers = { 'x-api-key': config.catalogSourceKey, accept: 'application/json' };
  if (platform) headers['x-platform'] = platform;
  const url = `${config.catalogSourceUrl}${path}${qs.size ? `?${qs}` : ''}`;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(config.catalogTimeoutMs) });
  const text = await r.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${r.status}, not JSON`);
  }
  if (r.status === 200 || r.status === 400 || r.status === 404) return { status: r.status, body };
  throw new Error(`HTTP ${r.status}`);
}

/**
 * GET `path` (e.g. "/categories") from the admin catalog with `query` (only these params are sent).
 * Resolves to { status, body } (body = parsed JSON), or null when the caller should use the local catalog.
 */
export async function fromCatalog(req, path, query = {}) {
  if (!catalogSourceEnabled()) return null;
  const platform = platformOf(req);
  const key = `${platform}|${path}|${JSON.stringify(Object.entries(query).sort())}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < config.catalogCacheTtl * 1000) return hit;
  if (!inflight.has(key)) {
    inflight.set(
      key,
      load(path, query, platform)
        .then((res) => {
          if (res.status === 200) remember(key, { at: Date.now(), ...res });
          return res;
        })
        .catch((e) => {
          logOutage(path, e.name === 'TimeoutError' ? 'timeout' : e.message);
          return hit || null;
        })
        .finally(() => inflight.delete(key))
    );
  }
  return inflight.get(key);
}

export function relay(res, { status, body }, maxAge = 30) {
  res.status(status);
  res.set('Cache-Control', status === 200 ? `public, max-age=${maxAge}` : 'no-store');
  res.json(body);
}

export const clearCatalogCache = () => cache.clear(); // tests
