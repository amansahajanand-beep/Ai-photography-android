const fs = require("fs");
const ailabService = require("../../services/ailab/ailab.service");

// Same response shape as the hairstyle controller: { success, image } / { success: false, error }.
const handle = (feature, service) => async (req, res) => {
    const startedAt = Date.now();

    try {
        const result = await service(req);
        console.log(`[ailab] ${feature} ok in ${Date.now() - startedAt}ms`);
        res.json(result);
    } catch (error) {
        const status = error.status || 500;
        console.error(`[ailab] ${feature} failed (${status}) in ${Date.now() - startedAt}ms: ${error.message}`);

        res.status(status).json({
            success: false,
            error: status === 500 ? "Internal server error" : error.message,
            ...(error.code ? { code: error.code } : {}),
        });
    } finally {
        if (req.file) fs.unlink(req.file.path, () => {}); // the upload is only needed for the upstream call
    }
};

exports.aiPhotography = handle("ai-photography", ailabService.aiPhotography);
exports.portraitAnimation = handle("portrait-animation", ailabService.portraitAnimation);
exports.smartSkin = handle("smart-skin", ailabService.smartSkin);
