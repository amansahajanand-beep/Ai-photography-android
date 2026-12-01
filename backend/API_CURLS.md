# API cURL commands (Postman: Import > Raw text > paste any curl)

Base URL: `http://localhost:3000` (PORT env se change hota hai)

## 1. Main API (AI Photography / Cartoon / Carousel)

```bash
# Health check
curl --location 'http://localhost:3000/health'

# All categories
curl --location 'http://localhost:3000/api/categories'

# Category by id  (id = [A-Za-z0-9_-], max 64)
curl --location 'http://localhost:3000/api/categories/CATEGORY_ID'

# Images list (limit 1-50, default 20; category & cursor optional)
curl --location 'http://localhost:3000/api/images?category=CATEGORY_ID&limit=20'

# Images next page (cursor pichle response se)
curl --location 'http://localhost:3000/api/images?category=CATEGORY_ID&limit=20&cursor=CURSOR'

# Single image by id
curl --location 'http://localhost:3000/api/images/IMAGE_ID'

# Static template preview image
curl --location 'http://localhost:3000/templates/FILE_NAME.jpg'
```

## 2. Hair API (prefix `/hair`)

```bash
# API info
curl --location 'http://localhost:3000/hair/'

# Categories
curl --location 'http://localhost:3000/hair/api/categories'

# All images (page, limit optional)
curl --location 'http://localhost:3000/hair/api/images?page=1&limit=20'

# Images by category + subcategory (query)
curl --location 'http://localhost:3000/hair/api/images?category=home&subcategory=men_hairstyles&page=1&limit=20'

# Images by category (path)
curl --location 'http://localhost:3000/hair/api/images/home'

# Images by category/subcategory (path)
curl --location 'http://localhost:3000/hair/api/images/home/men_hairstyles'

# All videos
curl --location 'http://localhost:3000/hair/api/videos'

# Videos by category (query)
curl --location 'http://localhost:3000/hair/api/videos?category=IntroVideo'

# Videos by category (path)
curl --location 'http://localhost:3000/hair/api/videos/HomeVideo'

# Specific image file
curl --location 'http://localhost:3000/hair/images/Beard/AnchorBeardClean%20(AnchorBeardClean).png'

# Register device: new device_id gets 50 free tokens (201), existing returns balance (200)
curl --location 'http://localhost:3000/hair/api/register-device' \
--header 'Content-Type: application/json' \
--data '{"device_id": "DEVICE_123"}'

# Generate HAIRSTYLE (multipart/form-data)
curl --location 'http://localhost:3000/hair/api/hairstyle' \
--form 'image=@"/path/to/photo.jpg"' \
--form 'hair_style="HAIRSTYLE_NAME"' \
--form 'color="black"' \
--form 'device_id="DEVICE_123"' \
--form 'is_premium="false"' \
--form 'platform="android"' \
--form 'app_version="1.0.0"' \
--form 'user_id="USER_1"'

# Generate BEARD (hair_style/color nahi bhejna)
curl --location 'http://localhost:3000/hair/api/hairstyle' \
--form 'image=@"/path/to/photo.jpg"' \
--form 'beard_style="BEARD_STYLE_NAME"' \
--form 'device_id="DEVICE_123"' \
--form 'is_premium="false"' \
--form 'platform="android"' \
--form 'app_version="1.0.0"'
```

### Notes
- `/hair/api/hairstyle`: `image`, `device_id`, `is_premium` ("true"/"false") required. Ya to `hair_style` + `color`, ya sirf `beard_style` — dono saath nahi.
- `platform` sirf `android` / `ios`. `app_version`, `user_id` optional.
- Free limit 1 generation per device_id (premium ke liye unlimited).
- Hair routes pe 300 req / 15 min rate limit; main API CORS sirf GET allow karta hai.

## Top Carousel festivals - normal category APIs

```bash
# top_carousel now has children (the festivals): preview_url (video), media_type and timing (HH:MM:SS)
curl --location 'http://localhost:3000/api/categories'

# One festival (no images field) / top_carousel with all festivals, each festival carrying an 'images' array of URLs
curl --location 'http://localhost:3000/api/categories/diwali'
curl --location 'http://localhost:3000/api/categories/top_carousel'

# Templates of one festival, or of all of them
curl --location 'http://localhost:3000/api/images?category=diwali&limit=20'
curl --location 'http://localhost:3000/api/images?category=top_carousel&limit=50'

# Static media (public/Images/Top Carousel/<Name>/<file>.jpg, public/Videos/Top Carousel/<file>.mp4)
curl --location 'http://localhost:3000/Videos/Top%20Carousel/diwali_magic_2k.mp4' --header 'Range: bytes=0-99'
```

## Top Carousel ordering (admin; needs ADMIN_API_KEY in .env)

```bash
# Move an entry to a position (1 = first)
curl --location --request PATCH 'http://localhost:3000/admin/top-carousel/diwali/position' \
--header 'x-admin-key: ADMIN_API_KEY' --header 'Content-Type: application/json' \
--data-raw '{ "position": 1 }'

# Set the whole order (unlisted ids follow in their current order)
curl --location --request PUT 'http://localhost:3000/admin/top-carousel/order' \
--header 'x-admin-key: ADMIN_API_KEY' --header 'Content-Type: application/json' \
--data-raw '{ "order": ["diwali", "christmas"] }'
```
