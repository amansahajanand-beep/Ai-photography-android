const usageService = require("../../services/hairstyle-api/usage.service");
const adminTokens = require("../../services/hairstyle-api/adminTokens.service");

const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const fail = (res, status, code, error) => res.status(status).json({ success: false, error, code });

// GET /api/admin/tokens/:device_id -> { success, data: { device_id, tokens } } | 404
exports.getBalance = async (req, res) => {
    try {
        const deviceId = usageService.normalizeDeviceId(req.params.device_id);
        if (!deviceId) return fail(res, 400, "DEVICE_ID_INVALID", "device_id is invalid");
        const tokens = await adminTokens.getBalance(deviceId);
        if (tokens === null) return fail(res, 404, "DEVICE_NOT_FOUND", "device not found");
        return res.json({ success: true, data: { device_id: deviceId, tokens } });
    } catch (e) {
        console.error("admin getBalance error:", e.message);
        return fail(res, 500, "INTERNAL_ERROR", "Internal server error");
    }
};

// POST /api/admin/tokens/add  headers: x-admin-key, Idempotency-Key   body: { device_id, amount, reason }
exports.addTokens = async (req, res) => {
    try {
        const key = req.get("idempotency-key") || "";
        if (!KEY_PATTERN.test(key)) return fail(res, 400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required (8-128 chars: letters, digits, . _ : -)");
        const body = req.body || {};
        const deviceId = typeof body.device_id === "string" ? usageService.normalizeDeviceId(body.device_id) : null;
        if (!deviceId) return fail(res, 400, "DEVICE_ID_INVALID", "device_id is missing or invalid");
        const amount = body.amount;
        if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1 || amount > adminTokens.MAX_AMOUNT) {
            return fail(res, 400, "AMOUNT_INVALID", `amount must be a whole number from 1 to ${adminTokens.MAX_AMOUNT}`);
        }
        const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";

        const out = await adminTokens.addTokens({ deviceId, amount, reason, key });
        if (out.status === "not_found") return fail(res, 404, "DEVICE_NOT_FOUND", "device not found");
        if (out.status === "reused") return fail(res, 409, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different request");
        if (out.status === "in_progress") return fail(res, 409, "REQUEST_IN_PROGRESS", "This request is already being processed, or its result is unknown. Check the balance before retrying");
        return res.json({ success: true, data: { device_id: deviceId, tokens: out.tokens, added: amount, duplicate: out.duplicate } });
    } catch (e) {
        console.error("admin addTokens error:", e.message);
        return fail(res, 500, "INTERNAL_ERROR", "Internal server error");
    }
};
