const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");

const API_KEY = require("../../config/hairstyle-api/api");

// Overridable for tests; read lazily on every call.
const baseUrl = () => process.env.AILAB_BASE_URL || "https://www.ailabapi.com";
const pollIntervalMs = () => parseInt(process.env.AILAB_POLL_MS, 10) || 5000; // AILab recommends polling every 5s
const MAX_POLL_MS = 3 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 90 * 1000;

/** Error carrying the HTTP status the backend should answer with. */
class AilabError extends Error {
    constructor(status, message, code) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

// ---- image validation (by real content, not the client supplied mimetype) ----

function detectImageType(filePath) {
    const head = Buffer.alloc(12);
    const fd = fs.openSync(filePath, "r");
    try {
        fs.readSync(fd, head, 0, 12, 0);
    } finally {
        fs.closeSync(fd);
    }
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
    if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
    if (head.subarray(0, 4).toString() === "RIFF" && head.subarray(8, 12).toString() === "WEBP") return "webp";
    return null;
}

function assertImage(file, allowed) {
    if (!file) throw new AilabError(400, 'Image is required (multipart field "image")');
    const type = detectImageType(file.path);
    if (!type || !allowed.includes(type)) {
        throw new AilabError(415, `Unsupported image format. Allowed: ${allowed.join(", ")}`);
    }
}

// ---- upstream calls ----

function toAilabError(error) {
    if (error instanceof AilabError) return error;

    if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
        return new AilabError(504, "AILab request timed out");
    }

    const data = error.response?.data;
    const message =
        data?.error_msg || data?.error_detail?.message || error.message || "AILab request failed";
    const code = data?.error_detail?.code || data?.error_code_str;
    const upstream = error.response?.status;

    // Bad input (no face, image too big, ...) is the caller's problem; everything else
    // (bad key, quota, outage) is not, and is reported as a bad gateway.
    if (upstream === 400 || upstream === 422) return new AilabError(422, message, code);
    if (upstream === 429) return new AilabError(429, message, code);
    return new AilabError(502, message, code);
}

// A 200 response can still carry a business error.
function assertProviderOk(data) {
    if (data?.error_code && data.error_code !== 0) {
        throw new AilabError(
            422,
            data.error_msg || data.error_detail?.message || "AILab rejected the request",
            data.error_detail?.code
        );
    }
}

async function postImage(pathname, file, fields) {
    const form = new FormData();
    form.append("image", fs.createReadStream(file.path), {
        filename: file.originalname || "image",
        contentType: file.mimetype,
    });
    for (const [key, value] of Object.entries(fields)) {
        if (value !== undefined) form.append(key, String(value));
    }

    try {
        // form.getHeaders() sets the multipart Content-Type with the right boundary.
        const response = await axios.post(`${baseUrl()}${pathname}`, form, {
            headers: { ...form.getHeaders(), "ailabapi-api-key": API_KEY },
            timeout: REQUEST_TIMEOUT_MS,
            maxBodyLength: Infinity,
        });
        console.log(`[ailab] ${pathname} response:`, JSON.stringify(response.data));
        assertProviderOk(response.data);
        return response.data;
    } catch (error) {
        throw toAilabError(error);
    }
}

async function pollTask(taskId) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < MAX_POLL_MS) {
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs()));

        let data;
        try {
            const response = await axios.get(`${baseUrl()}/api/common/query-async-task-result`, {
                params: { task_id: taskId },
                headers: { "ailabapi-api-key": API_KEY },
                timeout: 30 * 1000,
            });
            data = response.data;
        } catch (error) {
            throw toAilabError(error);
        }

        assertProviderOk(data);

        // 0 queued, 1 processing, 2 completed (3 = failed, as already handled by the hairstyle flow)
        if (data.task_status === 2) {
            console.log("[ailab] task result:", JSON.stringify(data));
            return data.data;
        }
        if (data.task_status === 3) throw new AilabError(422, "Image processing failed", "TASK_FAILED");
    }

    throw new AilabError(504, "Image processing timed out");
}

// Result shapes differ per endpoint (hairstyle: data.images[0], sync endpoints: data.image_url).
function extractImageUrl(data) {
    const url = data?.image_url || data?.images?.[0] || data?.image || findUrl(data);
    if (!url || typeof url !== "string") {
        // Log only the shape (keys), never the payload.
        console.error("[ailab] no image url in result, keys:", JSON.stringify(describe(data)));
        throw new AilabError(502, "AILab returned no result image");
    }
    return url;
}

// Fallback for endpoints whose result shape is not documented: first http(s) URL anywhere in the result.
function findUrl(value, depth = 0) {
    if (typeof value === "string") return /^https?:\/\//i.test(value) ? value : undefined;
    if (!value || typeof value !== "object" || depth > 4) return undefined;
    for (const child of Object.values(value)) {
        const found = findUrl(child, depth + 1);
        if (found) return found;
    }
    return undefined;
}

function describe(value, depth = 0) {
    if (Array.isArray(value)) return value.length ? [describe(value[0], depth + 1)] : [];
    if (value && typeof value === "object" && depth < 4) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, describe(v, depth + 1)]));
    }
    return value === null || value === undefined ? String(value) : typeof value;
}

module.exports = { AilabError, assertImage, postImage, pollTask, extractImageUrl };
