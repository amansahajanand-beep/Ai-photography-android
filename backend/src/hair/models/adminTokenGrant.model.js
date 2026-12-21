const mongoose = require("mongoose");
const { connection } = require("../config/db");

// Idempotency record for the admin token API (one per Idempotency-Key). It never touches `usages`.
// status "pending": the add was started (a retry must not add again); "done": tokens were added, result stored.
// Records expire after 30 days.
const schema = new mongoose.Schema(
    {
        idempotency_key: { type: String, required: true, unique: true, index: true },
        device_id: { type: String, required: true },
        amount: { type: Number, required: true },
        reason: { type: String },
        status: { type: String, enum: ["pending", "done"], default: "pending" },
        tokens_after: { type: Number }
    },
    { timestamps: true }
);
schema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

module.exports = connection.model("AdminTokenGrant", schema);
