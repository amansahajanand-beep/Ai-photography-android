const usageService = require("../services/hairstyle-api/usage.service");

const { costOf } = require("../services/hairstyle-api/coinCost.service");
const { templateCostFor } = require("../utils/hairApi/adminCatalog");

/**
 * Charges tokens for one generation, keyed by body.device_id (put it AFTER the multer upload
 * so multipart fields are parsed). The charge is atomic; if the generation fails
 * (HTTP >= 400 or {success:false}) the tokens are refunded.
 * A device_id seen for the first time is registered first, so it gets the welcome tokens.
 */
module.exports = (costEnvName) => async (req, res, next) => {
    try {
        // The template's own price (set in the admin panel) wins; otherwise the feature price.
        const templateCost = await templateCostFor(req.body).catch(() => null);
        const cost = templateCost !== null ? templateCost : await costOf(costEnvName);
        const b = req.body || {};
        console.log(`[spend] ${costEnvName} cost=${cost} (${templateCost !== null ? "template" : "feature fallback"}) template_id=${b.template_id || "-"} hair_style=${b.hair_style || "-"} beard_style=${b.beard_style || "-"} style_title=${(b.style_title || "-").slice(0, 40)} type=${b.type || "-"}`);
        if (cost === 0) return next();

        const raw = req.body?.device_id;
        if (typeof raw !== "string" || !raw.trim()) {
            return res.status(400).json({ success: false, error: "device_id is required", code: "DEVICE_ID_REQUIRED" });
        }
        const deviceId = usageService.normalizeDeviceId(raw);
        if (!deviceId) {
            return res.status(400).json({ success: false, error: "device_id is invalid", code: "DEVICE_ID_INVALID" });
        }

        await usageService.registerDevice(deviceId, usageService.extractDeviceMetadata(req.body));
        const remaining = await usageService.spendTokens(deviceId, cost);

        if (remaining === null) {
            const { tokens } = await usageService.registerDevice(deviceId);
            return res.status(402).json({
                success: false,
                error: "Not enough tokens. Please buy more tokens to continue.",
                code: "INSUFFICIENT_TOKENS",
                tokens,
                required: cost,
            });
        }

        // Expose the new balance to the controller / response, and refund on failure.
        res.locals.tokensRemaining = remaining;
        let refunded = false;
        const refund = () => {
            if (refunded) return;
            refunded = true;
            usageService.refundTokens(deviceId, cost).catch((e) => console.error("Token refund failed:", e));
        };
        const json = res.json.bind(res);
        res.json = (body) => {
            const failed = res.statusCode >= 400 || body?.success === false;
            if (failed) {
                refund();
                if (body && typeof body === "object") body = { ...body, tokens: remaining + cost };
            } else if (body && typeof body === "object" && !Array.isArray(body)) {
                body = { ...body, tokens: remaining };
            }
            return json(body);
        };
        return next();
    } catch (e) {
        console.error("spendTokens error:", e);
        return res.status(500).json({ success: false, error: "Internal server error" });
    }
};
