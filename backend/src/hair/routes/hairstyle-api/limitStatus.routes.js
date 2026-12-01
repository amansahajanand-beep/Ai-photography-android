const express = require("express");

const limitStatus = require("../../controllers/hairstyle-api/limitStatus.controller");

const router = express.Router();

router.post("/register-device", limitStatus.registerDevice);
router.post("/check-free-limit", limitStatus.registerDevice); // legacy name, same behaviour
module.exports = router;
