const usageService = require("../../services/hairstyle-api/usage.service");

// POST /api/register-device  (alias: POST /api/check-free-limit)
// Body: { device_id, platform?, app_version? }
// New device_id -> created with the welcome tokens (default 50). Known device_id -> current balance.
exports.registerDevice = async (req, res) => {
    try {
        const raw = req.body?.device_id;
        if (typeof raw !== "string" || !raw.trim()) {
            return res.status(400).json({ success: false, message: "device_id is required" });
        }

        const deviceId = usageService.normalizeDeviceId(raw);
        if (!deviceId) {
            return res.status(400).json({
                success: false,
                message: "device_id is invalid (1-128 chars: letters, digits, . _ : -)"
            });
        }

        const result = await usageService.registerDevice(
            deviceId,
            usageService.extractDeviceMetadata(req.body)
        );

        return res.status(result.is_new_user ? 201 : 200).json({
            success: true,
            data: {
                device_id: deviceId,
                is_new_user: result.is_new_user,
                welcome_tokens: result.welcome_tokens,
                tokens: result.tokens,
                message: result.is_new_user
                    ? `Welcome! ${result.welcome_tokens} free tokens added.`
                    : `You have ${result.tokens} token${result.tokens === 1 ? "" : "s"} remaining.`
            }
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
};
