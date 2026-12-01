const path = require("path");

// Hair section (merged from hair-backend). Paths are resolved from the backend root,
// so they work no matter which directory the server is started from.
const BACKEND_ROOT = path.resolve(__dirname, "..", "..", "..");

// Beard / Fun / Home images and the videos folder. Defaults to the copy in backend/public/hair (copied from
// hair-backend/public).
const PUBLIC_DIR = path.resolve(BACKEND_ROOT, process.env.HAIR_PUBLIC_DIR || "public/hair");
const UPLOADS_DIR = path.resolve(BACKEND_ROOT, process.env.HAIR_UPLOADS_DIR || "uploads");

module.exports = { PUBLIC_DIR, UPLOADS_DIR };
