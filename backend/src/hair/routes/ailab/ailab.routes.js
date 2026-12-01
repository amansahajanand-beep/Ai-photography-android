const express = require("express");

const { uploadImage } = require("../../middlewares/ailab/ailabUpload");
const spendTokens = require("../../middlewares/spendTokens");
const controller = require("../../controllers/ailab/ailab.controller");

const router = express.Router();

router.post("/ai-photography", uploadImage(10), spendTokens("TOKEN_COST_AI_PHOTOGRAPHY"), controller.aiPhotography);
router.post("/portrait-animation", uploadImage(5), spendTokens("TOKEN_COST_PORTRAIT_ANIMATION"), controller.portraitAnimation);
router.post("/smart-skin", uploadImage(6), spendTokens("TOKEN_COST_SMART_SKIN"), controller.smartSkin);

module.exports = router;
