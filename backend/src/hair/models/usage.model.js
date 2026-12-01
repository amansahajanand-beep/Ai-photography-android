const mongoose = require("mongoose");
const { connection } = require("../config/db");

const PLATFORMS = ["android", "ios"];

// One document per device_id. `tokens` is the current balance; the welcome grant is
// written exactly once (the field is absent until the first registration).
const usageSchema = new mongoose.Schema(
    {
        device_id: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            index: true
        },
        tokens: {
            type: Number,
            min: 0
        },
        welcome_tokens_granted: {
            type: Number,
            min: 0
        },
        welcome_granted_at: {
            type: Date
        },
        platform: {
            type: String,
            enum: PLATFORMS,
            trim: true,
            lowercase: true
        },
        app_version: {
            type: String,
            trim: true
        },
        last_used_at: {
            type: Date
        }
    },
    {
        timestamps: true
    }
);

usageSchema.index({ last_used_at: -1 });

module.exports = connection.model("Usage", usageSchema);
