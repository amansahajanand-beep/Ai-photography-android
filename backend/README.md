# AI Photography Backend

Node.js + Express + MongoDB (Mongoose) + optional Redis. Serves template metadata and CDN URLs only; no image bytes pass through Node.

## Data (from the JSON files in `../New Json`)
Imports every `*_templates.json` in `SEED_DIR` (default `../New Json`, 345 templates). Categories are the JSON category ids:

| id | name | images |
|---|---|---|
| ai_photography | AI Photography (group) | 19 |
| - 80s_90s | 80s & 90s | 7 |
| - linkedin_headshot | LinkedIn Headshot | 6 |
| - old_money | Old Money | 6 |
| hairstyle_men | Hairstyle Changer - Men | 101 |
| hairstyle_women | Hairstyle Changer - Women | 139 |
| ai_beard_styling | AI Beard Styling | 24 |
| ai_skin_enhancement | AI Skin Enhancement | 8 |
| cartoon_yourself | Cartoon Yourself | 49 |
| top_carousel | Top Carousel | 5 |

AI Photography templates carry `style_title_prompt` + `style_desc_prompt` (instead of `prompt`); both are returned with the same names.
Seeding also deletes categories/images that are no longer in the JSON (e.g. the old single `ai_photography` list and `home_top_row`).

### Preview images
`public/templates/<file>.jpg` holds the images from `../Images`, renamed to the file in each template's `preview_url`
(e.g. `Images/80s & 90s/Retro 80s Lounge.jpg` -> `public/templates/retro_80s_lounge.jpg`). The API serves them at `/templates/...`.
Upload that folder to the CDN as `/templates` (or leave `CDN_BASE_URL` empty to use this server's URLs).

Notes
- `preview_url` in the JSON is a placeholder (`https://YOUR-CDN/...`). Only the path is stored; set `CDN_BASE_URL` and the API returns `CDN_BASE_URL + path`. No re-seed needed when the CDN changes.
- Template fields are returned with the same names as in the JSON (`id`, `name`, `preview_url`, `num_inputs`, `min_people`, `aspect_ratio`, `cost_coins`, `gender`, `prompt`, `negative_prompt` when present) plus `category`. Only `preview_url` is rewritten to the CDN host, and `id` is the JSON template id.
- 6 templates appear both in their own category and in `home_top_row`. They are stored once per category (unique `{categoryId, templateId}`), and only the first occurrence is `canonical`, so the all-images feed has no repeats (335 unique).
- The data has no "retro"-style tags; add tags to the JSON if you need that kind of filter.

## Run
```bash
docker compose up -d        # MongoDB + Redis (or use your own)
cp .env.example .env
npm install
npm run seed                # idempotent; re-run any time the JSON changes
npm start
npm test                    # uses in-memory MongoDB + mock Redis
```

## API
All responses are JSON. Errors: `{"error":{"code":"...","message":"..."}}`.

### `GET /api/categories`
`{"data":[{"id":"ai_photography","name":"AI Photography","imageCount":14}, ...]}`

### `GET /api/categories/:id`
Same as above plus `colors:[{id,name,prompt}]` (hairstyle categories). 404 `CATEGORY_NOT_FOUND`.

### `GET /api/images?category=&limit=&cursor=`
| param | default | notes |
|---|---|---|
| category | all | a category id; 404 if unknown |
| page | 1 | 1-based page number |
| limit | 20 | 1-50 |
| cursor | - | opaque value from the previous `nextCursor` |

```json
{
  "data": [{"id":"80s_icon","name":"80s Icon","category":"ai_photography",
            "preview_url":"https://cdn.example.com/templates/80s_icon.jpg",
            "num_inputs":1,"min_people":1,"aspect_ratio":"9:16","cost_coins":15,
            "gender":"all","prompt":"A bold 1980s poster-style portrait. ...",
            "negative_prompt":"muted colors, modern minimal design"}],
  "pagination": {"currentPage":1,"limit":20,"totalCount":49,"totalPages":3,
                 "hasNextPage":true,"hasPrevPage":false,"nextPage":2,"prevPage":null},
  "nextCursor": "MTQ",
  "hasNextPage": true
}
```
Last page: `nextCursor: null`, `hasNextPage: false`. Errors: 400 `VALIDATION_ERROR`, 400 `INVALID_CURSOR`.

### `GET /api/images/:id`
Same object as a list item. `:id` is the JSON template id (e.g. `80s_icon`). 400 `INVALID_ID`, 404 `IMAGE_NOT_FOUND`.

### `GET /health`
200 when MongoDB is connected, else 503 (for load balancers).

## Design
- **Cursor pagination**: each image has a stable global `seq`. Cursor = last `seq`; query is `{categoryId, seq > cursor}` sorted by `seq`, fetching `limit+1` rows to compute `hasNextPage`. No `skip()`, no `count()`.
- **Indexes**: unique `{categoryId, templateId}`; `{categoryId, seq}` (category feed); `{canonical, seq}` (all feed). Verified with `explain()` in tests (IXSCAN, no COLLSCAN). Category counts are precomputed at seed time.
- **Projections + `.lean()`** on every query; prompts are `select:false`.
- **Connection pool**: `MONGO_MAX_POOL` (default 50) / `MONGO_MIN_POOL` per instance. Size so `instances x maxPool` stays under the MongoDB connection limit.
- **Redis cache**: the serialized JSON response is cached (`CACHE_TTL_SECONDS`). Keys are namespaced by `cache:version`, which the seed script increments, so re-seeding invalidates everything. Concurrent misses in one process share a single DB query. If Redis is down or unset the API transparently reads from MongoDB.
- **Stateless**: no sessions or in-process state besides request coalescing, so run any number of instances behind a load balancer (e.g. `pm2 -i max` or containers). Responses carry `Cache-Control: public, max-age=60` (300 for detail) so a CDN/iOS URLSession can cache too. Gzip enabled.
- **Production**: `autoIndex` is off when `NODE_ENV=production`; `npm run seed` runs `syncIndexes()`. Rate limiting is expected at the gateway/CDN (an in-memory limiter would not be shared across instances).
## Project structure (ES modules)
```
src/
  routes/index.js            route -> controller mapping only
  controllers/               request/response handling (image, category)
  validators/                zod / id validation
  middlewares/               asyncHandler, error + 404 handlers
  services.js                queries, caching, DTO mapping
  models/  utils/  cache.js  db.js  config.js  app.js  server.js
scripts/seed.js              importer
test/                        node:test + supertest
```

## Category groups
`config/categories.json` defines parent groups (not present in the JSON), with an optional `subTitle` per child:
- `ai_photography` -> `linkedin_headshot`, `old_money` + the Top Carousel categories `christmas`, `cinematic` (same records, not copies). `80s_90s` is hidden from the lists but stays in the DB and is still served by `?category=80s_90s`.
- `hairstyle` -> `hairstyle_men` (Men), `hairstyle_women` (Women), `hairstyle_baby` (Baby, empty: no baby data in the JSON)
- `fun` -> `fun_men`, `fun_women`, `fun_baby` (empty in this catalog; Fun images are served by the hair section below)
- `GET /api/categories` returns top-level items; groups carry `children: [...]`.
- `GET /api/images?category=hairstyle` returns images of all its children (cursor pagination unchanged); `category=hairstyle_men` returns just that child.
- Re-run `npm run seed` after editing the file.

## Hair section (merged from hair-backend)
All hair-backend features run inside this server under the `/hair` prefix, with the same responses as before
(only the base URL changes: `http://host:3000/api/...` -> `http://host:3001/hair/api/...`).

| route | |
|---|---|
| `GET /hair/` | API info |
| `GET /hair/api/categories` | Beard, Fun, Home |
| `GET /hair/api/images?category=&subcategory=&page=&limit=` (or `/hair/api/images/:category/:subCategory?`) | images |
| `GET /hair/api/videos[/:category]` | videos / home + intro images |
| `GET /hair/images/...`, `GET /hair/videos/...` | files |
| `POST /hair/api/hairstyle` | hairstyle or beard generation (AILab) |
| `POST /hair/api/register-device` | new device_id gets 50 free tokens; returns balance (`/check-free-limit` is an alias) |

- Code: `src/hair/` (CommonJS, kept as in hair-backend; routes adapted to Express 5).
- Images/videos: `HAIR_PUBLIC_DIR` (default `public/hair`, copied from hair-backend/public). Uploads: `HAIR_UPLOADS_DIR` (default `uploads`).
- Usage + generation history: separate MongoDB connection `HAIR_MONGODB_URI` (default the old `hair-backend` DB, so existing usage is kept).
- `API_KEY` = AILab key. `npm run hair:migrate-usage` = old usage.json -> MongoDB migration.

## Welcome tokens
Every new `device_id` gets `WELCOME_TOKENS` (default 50) free tokens, granted once. `POST /hair/api/register-device` (alias `/hair/api/check-free-limit`) body `{device_id}` creates the device and returns its balance.
