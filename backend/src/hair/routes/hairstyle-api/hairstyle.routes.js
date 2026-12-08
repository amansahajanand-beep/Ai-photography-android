const express = require("express");

const upload = require("../../middlewares/hairstyle-api/upload");

const spendTokens = require("../../middlewares/spendTokens");
const mockAi = require("../../middlewares/mockAi");
const { mockAiFree } = mockAi;
const hairstyleController = require("../../controllers/hairstyle-api/hairstyle.controller");

const router = express.Router();

router.post(
    "/hairstyle",
    upload.single("image"),
    mockAiFree,
    spendTokens("TOKEN_COST_HAIRSTYLE"),
    mockAi,
    hairstyleController.changeHairstyle
);

module.exports = router;