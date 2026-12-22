const { AilabError, assertImage, postImage, pollTask, extractImageUrl } = require("./ailab.client");

const IMAGE_SIZES = ["auto", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];

// `type` values accepted by portrait-animation (AILab "Cartoon Yourself").
const PORTRAIT_TYPES = [
    "jpcartoon", "anime", "retro_anime_90s", "shoujo_manga", "black_white_manga", "korean_webtoon",
    "hkcartoon", "hongkong", "amcartoon", "comic", "classic_cartoon", "tccartoon", "ukiyoe_cartoon",
    "animation3d", "3d_cartoon", "3d", "3d_game", "pixar", "pixar_plus", "handdrawn", "sketch",
    "pencil_drawing_2", "colored_pencil", "watercolor", "gouache", "oil_painting", "pastel_drawing",
    "ink_wash", "claborate", "paper_cut", "fashion_illustration", "concept_art", "flat_vector",
    "sticker_cartoon", "low_poly", "pixel_art", "clay_animation", "felt_doll", "western", "angel",
    "demon", "avatar", "cyberpunk", "steampunk", "noir_comic", "bopu_cartoon", "crayon_childlike",
    "artstyle", "famous",
];

const text = (value) => (typeof value === "string" ? value.trim() : "");

function degree(value, name, fallback) {
    if (value === undefined || value === "") return fallback;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 1.5) {
        throw new AilabError(400, `${name} must be a number between 0 and 1.5`);
    }
    return n;
}

/** AI Photography: asynchronous (task_id, then polling). */
exports.PORTRAIT_TYPES = PORTRAIT_TYPES;

exports.aiPhotography = async (req) => {
    const styleTitle = text(req.body?.style_title);
    const styleDesc = text(req.body?.style_desc);
    const imageSize = text(req.body?.image_size) || "auto";

    assertImage(req.file, ["jpeg", "png", "webp"]);
    if (!styleTitle) throw new AilabError(400, "style_title is required");
    if (!styleDesc) throw new AilabError(400, "style_desc is required");
    if (styleTitle.length > 500) throw new AilabError(400, "style_title must be at most 500 characters");
    if (styleDesc.length > 1000) throw new AilabError(400, "style_desc must be at most 1000 characters");
    if (!IMAGE_SIZES.includes(imageSize)) {
        throw new AilabError(400, `image_size must be one of: ${IMAGE_SIZES.join(", ")}`);
    }

    const created = await postImage("/api/image/effects/ai-photography", req.file, {
        style_title: styleTitle,
        style_desc: styleDesc,
        image_size: imageSize,
    });

    if (!created.task_id) {
        throw new AilabError(502, created.error_msg || "AILab did not return a task_id");
    }

    console.log("[ailab] ai-photography task", created.task_id);
    const result = await pollTask(created.task_id);

    return { success: true, image: extractImageUrl(result), task_id: created.task_id };
};

/** Portrait Animation: synchronous. Falls back to polling if the provider answers with a task_id. */
exports.portraitAnimation = async (req) => {
    const type = text(req.body?.type);
    const taskType = text(req.body?.task_type) || "sync";

    assertImage(req.file, ["jpeg", "png"]);
    if (!type) throw new AilabError(400, "type is required (animation style, e.g. jpcartoon)");
    if (!PORTRAIT_TYPES.includes(type)) {
        throw new AilabError(400, `Invalid type "${type}". Allowed: ${PORTRAIT_TYPES.join(", ")}`);
    }
    if (taskType !== "sync") throw new AilabError(400, 'task_type must be "sync"');

    const created = await postImage("/api/portrait/effects/portrait-animation", req.file, {
        task_type: "sync",
        type,
    });

    if (created.data) {
        return { success: true, image: extractImageUrl(created.data) };
    }
    if (created.task_id) {
        console.log("[ailab] portrait-animation task", created.task_id);
        const result = await pollTask(created.task_id);
        return { success: true, image: extractImageUrl(result), task_id: created.task_id };
    }
    throw new AilabError(502, "AILab returned no result");
};

/** Smart Skin: synchronous. */
exports.smartSkin = async (req) => {
    const retouchDegree = degree(req.body?.retouch_degree, "retouch_degree", 1.0);
    const whiteningDegree = degree(req.body?.whitening_degree, "whitening_degree", undefined);

    assertImage(req.file, ["jpeg", "png"]);

    const created = await postImage("/api/portrait/effects/smart-skin", req.file, {
        retouch_degree: retouchDegree,
        whitening_degree: whiteningDegree,
    });

    return { success: true, image: extractImageUrl(created.data) };
};
