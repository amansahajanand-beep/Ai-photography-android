import Redis from 'ioredis';
import config from './config.js';

let client = null;
const inflight = new Map();

export function init(injected) {
  if (injected) {
    client = injected;
  } else if (config.redisUrl) {
    client = new Redis(config.redisUrl, {
      lazyConnect: false,
      enableOfflineQueue: false, // fail fast when Redis is down -> fall back to MongoDB
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      retryStrategy: (n) => Math.min(n * 200, 5000),
    });
  }
  if (client) client.on('error', () => {}); // never crash on cache errors
  return client;
}

// Version namespace: the seed script bumps it, invalidating every cached payload at once.
async function version() {
  if (!client) return '0';
  try {
    return (await client.get('cache:version')) || '0';
  } catch {
    return '0';
  }
}

// Returns the cached JSON string, or builds it with `loader`, caches and returns it.
// Concurrent misses for the same key share one loader call (no thundering herd per instance).
export async function wrap(key, loader, ttl = config.cacheTtl, cacheable = () => true) {
  const k = `v${await version()}:${key}`;
  if (client) {
    try {
      const hit = await client.get(k);
      if (hit) return hit;
    } catch {}
  }
  if (inflight.has(k)) return inflight.get(k);
  const p = (async () => {
    const data = await loader();
    const body = JSON.stringify(data);
    if (client && cacheable(data)) client.set(k, body, 'EX', ttl).catch(() => {});
    return body;
  })().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

export async function bumpVersion() {
  if (!client) return;
  try {
    await client.incr('cache:version');
  } catch (e) {
    console.warn('Redis unavailable, cache version not bumped:', e.message);
  }
}

export async function close() {
  if (client) await client.quit().catch(() => {});
  client = null;
}

