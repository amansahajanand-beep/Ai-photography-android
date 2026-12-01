# API Flow & Categories

Base URL: `http://localhost:3000` (set `PORT` in `.env`)

## Diagram

```mermaid
flowchart LR
  C([Client / Postman]) --> S{{Express server}}

  S --> G1["1. SYSTEM"]
  S --> G2["2. AI PHOTOGRAPHY (MongoDB)"]
  S --> G3["3. STATIC FILES"]
  S --> G4["4. HAIR SECTION  /hair  (sub-app)"]

  G1 --> H["GET /health"]

  G2 --> A1["GET /api/categories"]
  G2 --> A2["GET /api/categories/:id"]
  G2 --> A3["GET /api/images?category=&limit=&cursor="]
  G2 --> A4["GET /api/images/:id"]

  G3 --> T["GET /templates/:file.jpg"]

  G4 --> H1["GET /hair/  (info)"]
  G4 --> H2["GET /hair/api/categories"]
  G4 --> H3["GET /hair/api/images[/:category[/:sub]]"]
  G4 --> H4["GET /hair/api/videos[/:category]"]
  G4 --> H5["GET /hair/images/*path  (file)"]
  G4 --> H6["POST /hair/api/check-free-limit"]
  G4 --> H7["POST /hair/api/hairstyle  (multipart)"]

  H6 -->|"device_id"| U[(Usage in MongoDB)]
  H7 --> V{"is_premium? limit ok?"}
  V -->|no| X["error: limit expired"]
  V -->|yes| AI["AILab API: hairstyle / beard"]
  AI -->|poll task every 2s| AI
  AI --> R["success + image URL, usage +1"]
```

## Typical app flow

```mermaid
sequenceDiagram
  participant App
  participant API
  participant AILab
  App->>API: GET /hair/api/categories
  App->>API: GET /hair/api/images?category=home&subcategory=men_hairstyles
  App->>API: POST /hair/api/register-device {device_id}
  API-->>App: is_new_user / tokens (new device gets 50)
  App->>API: POST /hair/api/hairstyle (image, hair_style, color, device_id, is_premium)
  API->>AILab: create task
  loop until done
    API->>AILab: query task result
  end
  API-->>App: {success, image}
```

## Endpoints

| Group | Method | Path | Notes |
|---|---|---|---|
| System | GET | `/health` | 200 ok / 503 db down |
| AI Photography | GET | `/api/categories` | all categories |
| AI Photography | GET | `/api/categories/:id` | id: `[A-Za-z0-9_-]{1,64}` |
| AI Photography | GET | `/api/images` | query: `category`, `limit` (1-50, default 20), `cursor` |
| AI Photography | GET | `/api/images/:id` | one image/template |
| Static | GET | `/templates/:file` | preview images |
| Hair | GET | `/hair/` | API info |
| Hair | GET | `/hair/api/categories` | |
| Hair | GET | `/hair/api/images` | query: `category`, `subcategory`, `page`, `limit` |
| Hair | GET | `/hair/api/images/:category/:sub` | path form |
| Hair | GET | `/hair/api/videos` | query: `category` (e.g. IntroVideo, HomeVideo) |
| Hair | GET | `/hair/api/videos/:category` | |
| Hair | GET | `/hair/images/*path` | raw image file |
| Hair | POST | `/hair/api/check-free-limit` | JSON `{device_id}` |
| Hair | POST | `/hair/api/hairstyle` | multipart: `image`, `device_id`, `is_premium` (required), then `hair_style`+`color` OR `beard_style` |

## curl

```bash
BASE=http://localhost:3000

curl $BASE/health
curl $BASE/api/categories
curl $BASE/api/categories/CATEGORY_ID
curl "$BASE/api/images?category=CATEGORY_ID&limit=20"
curl "$BASE/api/images?limit=20&cursor=CURSOR"
curl $BASE/api/images/IMAGE_ID
curl -O $BASE/templates/FILE.jpg

curl $BASE/hair/
curl $BASE/hair/api/categories
curl "$BASE/hair/api/images?category=home&subcategory=men_hairstyles&page=1&limit=20"
curl $BASE/hair/api/images/home/men_hairstyles
curl $BASE/hair/api/videos
curl "$BASE/hair/api/videos?category=IntroVideo"
curl -O "$BASE/hair/images/Beard/FILE.png"

curl -X POST $BASE/hair/api/register-device \
  -H "Content-Type: application/json" \
  -d '{"device_id":"device-123"}'

# hairstyle
curl -X POST $BASE/hair/api/hairstyle \
  -F "image=@/path/photo.jpg" -F "hair_style=BuzzCut" \
  -F "color=black" -F "device_id=device-123" -F "is_premium=false"

# beard (no hair_style/color)
curl -X POST $BASE/hair/api/hairstyle \
  -F "image=@/path/photo.jpg" -F "beard_style=AnchorBeardClean" \
  -F "device_id=device-123" -F "is_premium=false"
```
