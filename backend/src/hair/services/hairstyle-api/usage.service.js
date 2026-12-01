const Usage = require("../../models/usage.model");

const DEVICE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function welcomeTokens() {
    const n = parseInt(process.env.WELCOME_TOKENS, 10);
    return Number.isInteger(n) && n >= 0 ? n : 50;
}

function normalizeDeviceId(value) {
    const id = typeof value === "string" ? value.trim() : "";
    return DEVICE_ID_PATTERN.test(id) ? id : null;
}

function extractDeviceMetadata(body = {}) {
    const platform = typeof body.platform === "string" ? body.platform.trim().toLowerCase() : "";
    const appVersion = typeof body.app_version === "string" ? body.app_version.trim() : "";

    return {
        platform: ["android", "ios"].includes(platform) ? platform : undefined,
        app_version: appVersion || undefined
    };
}

/**
 * Registers a device_id. The first time a device_id is seen it receives the welcome
 * tokens; every later call just returns the current balance (never grants again).
 * Atomic: concurrent first requests for the same device_id grant only once.
 */
async function registerDevice(deviceId, metadata = {}) {
    const grant = welcomeTokens();
    const now = new Date();

    const update = [
        {
            $set: {
                device_id: deviceId,
                tokens: { $ifNull: ["$tokens", grant] },
                welcome_tokens_granted: { $ifNull: ["$welcome_tokens_granted", grant] },
                welcome_granted_at: { $ifNull: ["$welcome_granted_at", now] },
                last_used_at: now,
                platform: metadata.platform ? metadata.platform : "$platform",
                app_version: metadata.app_version ? metadata.app_version : "$app_version"
            }
        }
    ];

    let before;
    for (let attempt = 0; ; attempt++) {
        try {
            before = await Usage.findOneAndUpdate({ device_id: deviceId }, update, {
                upsert: true,
                returnDocument: "before",
                updatePipeline: true,
                lean: true
            });
            break;
        } catch (e) {
            // Two first-time requests raced on the unique index: retry once, the doc exists now.
            if (e.code === 11000 && attempt === 0) continue;
            throw e;
        }
    }

    const isNewUser = !before || before.tokens === undefined || before.tokens === null;
    return {
        is_new_user: isNewUser,
        welcome_tokens: isNewUser ? grant : before.welcome_tokens_granted || 0,
        tokens: isNewUser ? grant : before.tokens
    };
}

/** Atomically spends `cost` tokens. Returns the new balance, or null if the balance is too low. */
async function spendTokens(deviceId, cost = 1) {
    const doc = await Usage.findOneAndUpdate(
        { device_id: deviceId, tokens: { $gte: cost } },
        { $inc: { tokens: -cost }, $set: { last_used_at: new Date() } },
        { returnDocument: "after", lean: true }
    );
    return doc ? doc.tokens : null;
}

/** Gives tokens back (e.g. after a failed generation). */
async function refundTokens(deviceId, amount = 1) {
    const doc = await Usage.findOneAndUpdate(
        { device_id: deviceId },
        { $inc: { tokens: amount } },
        { returnDocument: "after", lean: true }
    );
    return doc ? doc.tokens : null;
}

module.exports = {
    normalizeDeviceId,
    extractDeviceMetadata,
    registerDevice,
    spendTokens,
    refundTokens
};
