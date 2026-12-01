import 'dotenv/config';
import path from 'node:path';

const int = (v, d) => (v === undefined || v === '' ? d : parseInt(v, 10));

export default {
  env: process.env.NODE_ENV || 'development',
  port: int(process.env.PORT, 3000),
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/ai_photo',
  mongoMaxPool: int(process.env.MONGO_MAX_POOL, 50),
  mongoMinPool: int(process.env.MONGO_MIN_POOL, 5),
  redisUrl: process.env.REDIS_URL || '',
  cacheTtl: int(process.env.CACHE_TTL_SECONDS, 600),
  cdnBaseUrl: (process.env.CDN_BASE_URL || '').replace(/\/+$/, ''),
  seedDir: process.env.SEED_DIR || '../New Json',
  // Top Carousel: main.json + <id>_templates.json for each entry
  carouselDir: process.env.CAROUSEL_DIR || path.join(process.env.SEED_DIR || '../New Json', 'Top Caraosel'),
  // Top Carousel entries (ids from main.json) that are always shown first, in this order, e.g. "diwali" or "diwali,christmas".
  // Empty = the stored order is used as is.
  carouselFirst: [...new Set((process.env.TOP_CAROUSEL_FIRST || '').split(',').map((s) => s.trim()).filter(Boolean))],
  // Protects the /admin routes (Top Carousel ordering). Empty = admin routes disabled.
  adminApiKey: process.env.ADMIN_API_KEY || '',
  corsOrigin: process.env.CORS_ORIGIN || '*',
};
