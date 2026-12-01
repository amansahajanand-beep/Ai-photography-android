const multer = require("multer");

const { UPLOADS_DIR } = require("../../config/paths");

// Per-endpoint size limits from the AILab docs (the hairstyle upload middleware is left untouched).
const uploadImage = (maxMb) => {
    const single = multer({
        dest: UPLOADS_DIR,
        limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
    }).single("image");

    return (req, res, next) =>
        single(req, res, (error) => {
            if (!error) return next();

            const tooBig = error.code === "LIMIT_FILE_SIZE";
            res.status(tooBig ? 413 : 400).json({
                success: false,
                error: tooBig ? `Image is too large (max ${maxMb} MB)` : error.message,
            });
        });
};

module.exports = { uploadImage };
