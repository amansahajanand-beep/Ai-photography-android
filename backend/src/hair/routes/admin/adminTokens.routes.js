const express = require("express");
const adminTokenAuth = require("../../middlewares/adminTokenAuth");
const controller = require("../../controllers/admin/adminTokens.controller");

const router = express.Router();

router.use(adminTokenAuth);
router.post("/add", controller.addTokens);
router.get("/:device_id", controller.getBalance);

module.exports = router;
