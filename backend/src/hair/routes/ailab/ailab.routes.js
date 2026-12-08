const express = require("express");

const { uploadImage } = require("../../middlewares/ailab/ailabUpload");
const spendTokens = require("../../middlewares/spendTokens");
const mockAi = require("../../middlewares/mockAi");
const { mockAiFree } = mockAi;
const controller = require("../../controllers/ailab/ailab.controller");

const router = express.Router();

router.post("/ai-photography", uploadImage(10), mockAiFree, spendTokens("TOKEN_COST_AI_PHOTOGRAPHY"), mockAi, controller.aiPhotography);
router.post("/portrait-animation", uploadImage(5), mockAiFree, spendTokens("TOKEN_COST_PORTRAIT_ANIMATION"), mockAi, controller.portraitAnimation);
router.post("/smart-skin", uploadImage(6), mockAiFree, spendTokens("TOKEN_COST_SMART_SKIN"), mockAi, controller.smartSkin);

module.exports = router;
