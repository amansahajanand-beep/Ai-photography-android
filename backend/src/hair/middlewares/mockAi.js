const fs = require("fs");

/**
 * Test mode for the generation routes (hairstyle / beard, ai-photography, portrait-animation, smart-skin).
 *   MOCK_AI=true       AILab is NOT called; a fixed mockup image comes back in the normal response shape.
 *                      Tokens are still charged (and shown in `tokens`), so the token flow can be tested.
 *   MOCK_AI_FREE=true  (with MOCK_AI=true) no tokens are charged either.
 *   MOCK_AI_IMAGE      optional: absolute URL or a path on this server; default /templates/mockup.png.
 *
 * Route order: upload -> mockAiFree -> spendTokens -> mockAi -> real controller.
 */
const on = (name) => /^(1|true|yes|on)$/i.test(process.env[name] || "");
const enabled = () => on("MOCK_AI");

const imageUrl = (req) => {
    const configured = process.env.MOCK_AI_IMAGE || "/templates/mockup.png";
    if (/^https?:\/\//i.test(configured)) return configured;
    const base = (process.env.CDN_BASE_URL || "").replace(/\/+$/, "");
    if (base) return `${base}${configured}`;
    const proto = (req.get("x-forwarded-proto") || req.protocol).split(",")[0];
    return `${proto}://${req.get("host")}${configured}`;
};

const respond = (req, res, charged) => {
    if (req.file) fs.unlink(req.file.path, () => {});
    console.log(`[mock-ai] ${req.method} ${req.originalUrl} -> mockup image (no AI call, tokens ${charged ? "charged" : "not charged"})`);

    return res.json({
        success: true,
        image: imageUrl(req),
        mock: true,
    });
};

// After spendTokens: answers with the mockup (the charge already happened; spendTokens adds `tokens` to the body).
const mockAi = (req, res, next) => (enabled() ? respond(req, res, true) : next());

// Before spendTokens: with MOCK_AI_FREE the request is answered here, so nothing is charged.
const mockAiFree = (req, res, next) => (enabled() && on("MOCK_AI_FREE") ? respond(req, res, false) : next());

module.exports = mockAi;
module.exports.mockAiFree = mockAiFree;
