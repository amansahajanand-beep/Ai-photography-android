const crypto = require("crypto");
const rateLimit = require("express-rate-limit");

const digest = (s) => crypto.createHash("sha256").update(String(s)).digest();

// Only wrong keys (401) count, so a brute-force attempt is throttled while normal admin use is not
// (validation errors, unknown devices and idempotent replays never count).
const wrongKeyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (req, res) => res.statusCode !== 401,
    message: { success: false, error: "Too many requests. Please try again later.", code: "RATE_LIMITED" }
});

/**
 * Protects the admin token API. It uses its OWN key, ADMIN_TOKEN_API_KEY (header "x-admin-key"),
 * never ADMIN_API_KEY (carousel), API_KEY (AILab) or CATALOG_* keys. The key is read on every request,
 * and an empty key disables the endpoints (503). The key is never logged.
 */
function adminTokenAuth(req, res, next) {
    const expected = process.env.ADMIN_TOKEN_API_KEY || "";
    if (!expected) {
        return res.status(503).json({ success: false, error: "Admin token API is disabled", code: "ADMIN_TOKEN_API_DISABLED" });
    }
    const given = req.get("x-admin-key") || "";
    if (!crypto.timingSafeEqual(digest(given), digest(expected))) {
        return res.status(401).json({ success: false, error: "Invalid admin key", code: "UNAUTHORIZED" });
    }
    return next();
}

module.exports = [wrongKeyLimiter, adminTokenAuth];
module.exports.adminTokenAuth = adminTokenAuth;
