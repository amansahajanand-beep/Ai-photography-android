# AI Photography API Documentation

Base URL (local): `http://localhost:3000` (set `PORT` in `.env`)

The server is one Express app with three parts:

| Part | Prefix | Purpose | Data source |
|---|---|---|---|
| Main API | `/api` | Categories and templates (AI Photography, Cartoon, Top Carousel, ...) | MongoDB (filled by `npm run seed` from `New Json/`) |
| Hair API | `/hair` | Hairstyle / Beard / Fun images and videos, device tokens, AI generation | Image folders + AILab |
| Admin | `/admin` | Reorder the Top Carousel | MongoDB |
| Static | `/templates`, `/Images`, `/Videos` | Preview images and carousel videos | `backend/public/` |

Related files: [API_CURLS.md](../API_CURLS.md) (copy-paste curls), [API_FLOW.md](API_FLOW.md) (diagrams), `AI-Photography.postman_collection.json` (Postman).

---

## Conventions

- All responses are JSON unless noted. Keys in `/api` responses use the same names as the source JSON (`preview_url`, `cost_coins`, ...).
- `preview_url` is absolute: `CDN_BASE_URL` + the stored path (or this server if `CDN_BASE_URL` is empty).
- **Main API errors:** `{ "error": { "code": "...", "message": "..." } }`
- **Hair API errors:** `{ "success": false, "error" | "message": "..." }`
- Main API `GET` responses send `Cache-Control: public, max-age=60` (`300` for a single image). `/admin` responses are `no-store`.
- `id` values (category, image, carousel) must match `^[A-Za-z0-9_-]{1,64}$`.
- CORS: the main API allows `GET` only. The `/hair` sub-app allows `GET`/`POST` from its own allow-list of origins (requests without an `Origin` header, such as the mobile app, are always allowed).

---

## 1. System

### `GET /health`

| Status | Body |
|---|---|
| 200 | `{ "status": "ok" }` |
| 503 | `{ "status": "unavailable" }` (database not connected) |

---

## 2. Main API (`/api`)

### `GET /api/categories`

Top-level categories in display order. Groups (for example Hairstyle, Top Carousel) carry their sub-categories in `children`.

```json
{
  "data": [
    {
      "id": "old_money",
      "name": "Old Money",
      "imageCount": 20
    },
    {
      "id": "top_carousel",
      "name": "Top Carousel",
      "imageCount": 20,
      "children": [
        {
          "id": "diwali",
          "name": "Diwali",
          "subTitle": "Festival of lights",
          "imageCount": 5,
          "preview_url": "http://localhost:3000/Videos/Top%20Carousel/diwali_magic_720p.mp4",
          "media_type": "video",
          "timing": "00:00:05"
        }
      ]
    }
  ]
}
```

Category fields:

| Field | Type | Notes |
|---|---|---|
| `id`, `name` | string | |
| `gender` | string | only when the category has one |
| `subTitle` | string | optional |
| `imageCount` | number | templates in the category (for a group, the sum of its children) |
| `preview_url` | string | Top Carousel entries only: video or image shown in the carousel |
| `media_type` | `"video"` \| `"image"` | with `preview_url` |
| `timing` | string `HH:MM:SS` | with `preview_url`: how long to show it. Videos are measured from the file, images use 3 s |
| `children` | array | groups only |

### `GET /api/categories/:id`

One category. Adds `colors` (`[{ id, name, prompt }]`, used by the hairstyle categories). For a group it returns `children`; for `top_carousel` each child also carries `images`, an array of that festival's template preview URLs.

| Status | Code | When |
|---|---|---|
| 200 | | found |
| 404 | `CATEGORY_NOT_FOUND` | unknown or malformed id |

### `GET /api/images`

Templates, paginated. Without `category` it returns the combined feed (each template once).

| Query | Type | Default | Notes |
|---|---|---|---|
| `category` | id | all | A group id (for example `top_carousel`) returns the images of all its children |
| `page` | int >= 1 | 1 | page-number paging |
| `limit` | int 1-50 | 20 | |
| `cursor` | string | | `nextCursor` of the previous response (infinite scroll). When used, `currentPage` is `null` |

```json
{
  "data": [
    {
      "id": "velvet_lounge",
      "name": "Velvet Lounge",
      "category": "old_money",
      "preview_url": "http://localhost:3000/Images/Old%20Money/Velvet%20Lounge.jpg",
      "num_inputs": 1,
      "min_people": 1,
      "aspect_ratio": "9:16",
      "cost_coins": 15,
      "gender": "all",
      "style_title_prompt": "...",
      "style_desc_prompt": "..."
    }
  ],
  "pagination": {
    "currentPage": 1, "limit": 20, "totalCount": 20, "totalPages": 1,
    "hasNextPage": false, "hasPrevPage": false, "nextPage": null, "prevPage": null
  },
  "nextCursor": null,
  "hasNextPage": false
}
```

Template fields: `id`, `name`, `category`, `preview_url`, `num_inputs`, `min_people`, `aspect_ratio`, `cost_coins`, `gender` (`all`/`male`/`female`), and `prompt` where the template has one. These appear only when present: `negative_prompt`, `style_title_prompt`, `style_desc_prompt`, `before_image`, `value`, `color`, `description`, `subTitle`.

Errors: `400 VALIDATION_ERROR` (bad query), `404 CATEGORY_NOT_FOUND`.

### `GET /api/images/:id`

One template: `{ "data": { ...template } }`.

Errors: `400 INVALID_ID`, `404 IMAGE_NOT_FOUND`.

### Categories seeded from `New Json/`

| Category id | Source file |
|---|---|
| `80s_90s` | `80s&90s_templates.json` |
| `linkedin_headshot` | `linkedin_headshot_templates.json` |
| `old_money` | `old_money_templates.json` |
| `cartoon_yourself` | `cartoon_yourself_templates.json` |
| `ai_beard_styling`, `hairstyle_*`, `fun_*` | listed in the JSON, but the items come from the hair image folders |
| `ai_skin_enhancement` | `ai_skin_enhancement_templates.json` |
| `top_carousel` (group) | `top_carousel_templates.json` + `Top Caraosel/main.json` |
| `christmas`, `cinematic`, `diwali`, `halloween` | `Top Caraosel/<id>_templates.json` |

Run `npm run seed` in `backend/` after editing any of these files.

---

## 3. Static media

| Path | Serves | Notes |
|---|---|---|
| `GET /templates/<file>` | `public/templates` | cached 7 days |
| `GET /Images/<Category>/<file>` | `public/Images` | template previews |
| `GET /Videos/Top Carousel/<file>.mp4` | `public/Videos` | supports `Range` requests, so players can seek |

Encode spaces and special characters in URLs (`Top%20Carousel`).

---

## 4. Admin (`/admin`)

Needs the header `x-admin-key: <ADMIN_API_KEY>` (from `.env`). If no key is configured the routes return `503 ADMIN_DISABLED`. A wrong key returns `401 UNAUTHORIZED`. After 20 wrong attempts in 15 minutes the client gets `429 RATE_LIMITED`. Body limit: 16 KB.

### `PUT /admin/top-carousel/order`

Set the order of the carousel entries. Ids you leave out follow in their current order.

```json
{ "order": ["diwali", "christmas"] }
```

`order`: 1-200 ids, no duplicates.

### `PATCH /admin/top-carousel/:id/position`

Move one entry. `1` is the first position.

```json
{ "position": 1 }
```

Both return the updated order. Errors: `400 VALIDATION_ERROR`, `400 INVALID_ID`, `400 INVALID_REQUEST` (malformed JSON), `401`, `503`.

---

## 5. Hair API (`/hair`)

Responses use `{ "success": true, ... }`. Rate limit: 300 requests per 15 minutes per IP on the list and generation routes (`429` with `{ success: false, message }`).

### Browse

| Method | Path | Notes |
|---|---|---|
| GET | `/hair/` | API info |
| GET | `/hair/api/categories` | `{ success, count, categories }` |
| GET | `/hair/api/images` | all images, or filtered by `category`, `subcategory`, `page`, `limit` (default `page=1`, `limit=20`) |
| GET | `/hair/api/images/:category` | same, path form |
| GET | `/hair/api/images/:category/:subCategory` | same, path form (for example `home/men_hairstyles`) |
| GET | `/hair/api/videos` | all videos |
| GET | `/hair/api/videos/:category` | or `?category=` (for example `IntroVideo`, `HomeVideo`) |
| GET | `/hair/images/<category>/<file>` | raw image file |

### `POST /hair/api/register-device`

Register a device and get its token balance. Alias: `POST /hair/api/check-free-limit` (legacy name, same behaviour).

Body (JSON): `device_id` (required, 1-128 chars: letters, digits, `. _ : -`), `platform` (`android`/`ios`), `app_version`.

```json
{
  "success": true,
  "data": {
    "device_id": "DEVICE_123",
    "is_new_user": true,
    "welcome_tokens": 50,
    "tokens": 50,
    "message": "Welcome! 50 free tokens added."
  }
}
```

`201` for a new device (it gets `WELCOME_TOKENS`, default 50), `200` for a known one. `400` if `device_id` is missing or invalid.

### Token charging (applies to every generation route below)

- Each generation costs tokens, set in `.env`: `TOKEN_COST_HAIRSTYLE`, `TOKEN_COST_AI_PHOTOGRAPHY`, `TOKEN_COST_PORTRAIT_ANIMATION`, `TOKEN_COST_SMART_SKIN` (all default `1`; `0` makes it free).
- `device_id` is a required form field. An unseen device is registered automatically and gets the welcome tokens.
- The cost is taken before the call. If the generation fails (status >= 400 or `success: false`) the tokens are refunded.
- Every response includes the current balance as `tokens`.

| Status | `code` | Meaning |
|---|---|---|
| 400 | `DEVICE_ID_REQUIRED` / `DEVICE_ID_INVALID` | missing or malformed `device_id` |
| 402 | `INSUFFICIENT_TOKENS` | not enough tokens; body has `tokens` (balance) and `required` |

### `POST /hair/api/hairstyle` (multipart/form-data)

Change a hairstyle, or a beard.

| Field | Required | Notes |
|---|---|---|
| `image` | yes | the photo |
| `device_id` | yes | |
| `hair_style` + `color` | for a hairstyle | `color` is lower-cased (for example `black`, `blonde`) |
| `beard_style` | for a beard | never combine it with `hair_style`/`color` |
| `platform`, `app_version`, `user_id` | no | analytics; `platform` is `android` or `ios` |

```json
{ "success": true, "image": "https://.../result.png", "tokens": 49 }
```

Failure: `500 { "success": false, "error": "..." }` (for example `hair_style is required`, or `Image Generation Failed`), with the tokens refunded.

### `POST /hair/api/ai-photography` (multipart/form-data)

| Field | Required | Notes |
|---|---|---|
| `image` | yes | jpeg, png or webp, max 10 MB |
| `device_id` | yes | |
| `style_title` | yes | max 500 characters (template `style_title_prompt`) |
| `style_desc` | yes | max 1000 characters (template `style_desc_prompt`) |
| `image_size` | no | `auto` (default), `1:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`, `16:9`, `21:9` |

Success: `{ "success": true, "image": "<url>", "task_id": "...", "tokens": 49 }`

### `POST /hair/api/portrait-animation` (multipart/form-data)

Cartoon Yourself.

| Field | Required | Notes |
|---|---|---|
| `image` | yes | jpeg or png, max 5 MB |
| `device_id` | yes | |
| `type` | yes | the style, for example `jpcartoon`, `anime`, `pixar`, `watercolor`, `pixel_art`. The same ids as the `cartoon_yourself` templates |
| `task_type` | no | only `sync` |

Success: `{ "success": true, "image": "<url>", "tokens": 49 }`. An invalid `type` returns 400 with the list of allowed values.

### `POST /hair/api/smart-skin` (multipart/form-data)

| Field | Required | Notes |
|---|---|---|
| `image` | yes | jpeg or png, max 6 MB |
| `device_id` | yes | |
| `retouch_degree` | no | 0 to 1.5, default `1.0` |
| `whitening_degree` | no | 0 to 1.5 |

Success: `{ "success": true, "image": "<url>", "tokens": 49 }`

### Generation errors

For `ai-photography`, `portrait-animation` and `smart-skin`: `{ "success": false, "error": "...", "code"?: "..." }` with status `400` (bad input), `413` (image too large), `502` (AILab returned nothing) or `500`.

---

## Typical app flow

1. `GET /api/categories` to build the home screen (carousel entries have `preview_url`, `media_type` and `timing`).
2. `GET /api/images?category=<id>&page=1` to list the templates of a category.
3. On first launch, `POST /hair/api/register-device` with the device id, and show `tokens`.
4. Generate with the matching `POST /hair/api/...` route, sending the template's prompts and the `device_id`. Update the UI from the returned `tokens`; on `402`, show the buy-tokens screen.
