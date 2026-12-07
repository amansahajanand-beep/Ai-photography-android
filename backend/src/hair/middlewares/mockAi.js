const fs = require("fs");

/**
 * Test mode. With MOCK_AI=true in .env the generation routes (hairstyle / beard, ai-photography,
 * portrait-animation, smart-skin) do NOT call AILab and do NOT spend tokens: they return a fixed mockup image
 * in the normal response shape, so the app can be tested end to end for free.
 * Put it AFTER the multer upload (the uploaded file is deleted here) and BEFORE spendTokens.
 *
 * MOCK_AI_IMAGE (optional) = absolute URL or a path on this server; default /templates/mockup.png.
 */
const enabled = () => /^(1|true|yes|on)$/i.test(process.env.MOCK_AI || "");

const imageUrl = (req) => {
    const configured = process.env.MOCK_AI_IMAGE || "/templates/mockup.png";
    if (/^https?:\/\//i.test(configured)) return configured;
    const base = (process.env.CDN_BASE_URL || "").replace(/\/+$/, "");
    if (base) return `${base}${configured}`;
    const proto = (req.get("x-forwarded-proto") || req.protocol).split(",")[0];
    return `${proto}://${req.get("host")}${configured}`;
};

module.exports = (req, res, next) => {
    if (!enabled()) return next();

    if (req.file) fs.unlink(req.file.path, () => {});
    console.log(`[mock-ai] ${req.method} ${req.originalUrl} -> mockup image (no AI call, no tokens)`);

    return res.json({
        success: true,
        image: imageUrl(req),
        mock: true,
    });
};
