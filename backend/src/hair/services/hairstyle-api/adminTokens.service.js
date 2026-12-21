const Usage = require("../../models/usage.model");
const AdminTokenGrant = require("../../models/adminTokenGrant.model");

const MAX_AMOUNT = 100000;

/** Balance of an EXISTING device (null if the app never registered it). Never creates anything. */
async function getBalance(deviceId) {
    const doc = await Usage.findOne({ device_id: deviceId, tokens: { $type: "number" } }, { device_id: 1, tokens: 1 }).lean();
    return doc ? doc.tokens : null;
}

/**
 * Adds `amount` tokens to an existing device, at most once per idempotency key.
 * Returns { status: "ok", tokens, duplicate } | { status: "not_found" } | { status: "reused" } | { status: "in_progress" }.
 * No welcome tokens, no new device document: only `tokens` (and last_used_at is left alone) is changed, atomically with $inc.
 */
async function addTokens({ deviceId, amount, reason, key }) {
    let record;
    try {
        record = await AdminTokenGrant.create({ idempotency_key: key, device_id: deviceId, amount, reason, status: "pending" });
    } catch (e) {
        if (e.code !== 11000) throw e;
        const existing = await AdminTokenGrant.findOne({ idempotency_key: key }).lean();
        if (!existing) return { status: "in_progress" };
        if (existing.device_id !== deviceId || existing.amount !== amount) return { status: "reused" };
        if (existing.status === "done") return { status: "ok", tokens: existing.tokens_after, duplicate: true };
        return { status: "in_progress" }; // started earlier, result unknown: never add a second time
    }

    const doc = await Usage.findOneAndUpdate(
        { device_id: deviceId, tokens: { $type: "number" } },
        { $inc: { tokens: amount } },
        { returnDocument: "after", lean: true }
    );
    if (!doc) {
        await AdminTokenGrant.deleteOne({ _id: record._id }); // nothing was added: the key can be used again
        return { status: "not_found" };
    }
    await AdminTokenGrant.updateOne({ _id: record._id }, { $set: { status: "done", tokens_after: doc.tokens } });
    return { status: "ok", tokens: doc.tokens, duplicate: false };
}

module.exports = { getBalance, addTokens, MAX_AMOUNT };
