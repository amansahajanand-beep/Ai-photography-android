const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { PUBLIC_DIR } = require("./config/paths");
const imageService = require("./utils/hairApi/imageService");
const videoService = require("./utils/hairApi/videoService");
const imageRoutes = require("./routes/hairApi/imageRoutes");
const hairstyleRoutes = require("./routes/hairstyle-api/hairstyle.routes");
const limitStatusRoutes = require("./routes/hairstyle-api/limitStatus.routes");
const ailabRoutes = require("./routes/ailab/ailab.routes");
const adminTokensRoutes = require("./routes/admin/adminTokens.routes");

const app = express();

// ============================================
// Security
// ============================================

app.disable("x-powered-by");
app.use(helmet());

const allowedOrigins = [
  "http://localhost:3001",
  "https://hair.champslevl.com",
  "https://www.hair.champslevl.com",
];

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);

      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Origin not allowed by CORS"));
    },
    methods: ["GET", "POST"],
    credentials: false,
  })
);

const hairApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },
});

app.use("/api/categories", hairApiLimiter);
app.use("/api/images", hairApiLimiter);
app.use("/api/videos", hairApiLimiter);
app.use("/api/ai-photography", hairApiLimiter);
app.use("/api/portrait-animation", hairApiLimiter);
app.use("/api/smart-skin", hairApiLimiter);

// ============================================
// Middleware
// ============================================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Some clients glue the media "url" returned by /api/videos/:category (e.g. "/videos/get_coins/x.mp4") onto the
// "/hair/api/videos/" endpoint, producing /api/videos//videos/get_coins/x.mp4. Rewrite that to the real media path.
// Only paths with a further segment after videos|images match, so /api/videos and /api/videos/:category are untouched.
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") {
    req.url = req.url.replace(/^\/api\/videos\/+(videos|images)\/(?=.)/, "/$1/");
  }
  next();
});

app.use(express.static(PUBLIC_DIR));

// ============================================
// Load Images and Videos (before routes)
// ============================================

global.images = imageService.getImagesFromFolders();
global.videos = videoService.getVideosFromFolders();
console.log(
  `📁 Loaded ${Object.keys(global.images).length} image categories`
);
console.log(
  `🎬 Loaded ${Object.keys(global.videos).length} video categories`
);

// ============================================
// Routes
// ============================================

// Admin-managed media (Supabase Storage) under the same relative "/images/..." paths the app already loads.
app.get("/images/_media/*mediaPath", require("./utils/hairApi/adminCatalog").mediaRedirect);
app.use("/", imageRoutes);
app.use("/api", hairstyleRoutes);
app.use("/api", limitStatusRoutes);
app.use("/api", ailabRoutes);
// Admin Panel token API (own key ADMIN_TOKEN_API_KEY, header x-admin-key). Disabled (503) while the key is empty.
app.use("/api/admin/tokens", adminTokensRoutes);

// ============================================
// 404 Handler
// ============================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
    availableRoutes: {
      "GET /": "API info",
      "GET /api/categories": "Get all categories",
      "GET /api/images": "Get all images",
      "GET /api/images/:category": "Get images by category",
      "GET /api/videos": "Get all videos",
      "GET /api/videos/:category": "Get videos by category",
      "GET /images/:category/:filename": "Get specific image file",
      "POST /api/hairstyle": "Generate hairstyle or beard",
      "POST /api/register-device": "Register device_id and get welcome tokens", "POST /api/check-free-limit": "Same as register-device (token balance)",
      "POST /api/ai-photography": "AI Photography (image, style_title, style_desc, image_size)",
      "POST /api/portrait-animation": "Portrait animation (image, type, task_type=sync)",
      "POST /api/smart-skin": "Smart skin retouch (image, retouch_degree)",
    },
  });
});

// ============================================
// Error Handler
// ============================================

app.use((err, req, res, next) => {
  console.error("Error:", err);

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      success: false,
      message: "Access denied.",
    });
  }

  res.status(500).json({
    success: false,
    message: "Internal server error",
    error:
      process.env.NODE_ENV === "development"
        ? err.message
        : undefined,
  });
});

module.exports = app;
