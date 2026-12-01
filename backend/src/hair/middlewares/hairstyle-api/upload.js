const multer = require("multer");
const path = require("path");

const { UPLOADS_DIR } = require("../../config/paths");

const upload = multer({
    dest: UPLOADS_DIR
});

module.exports = upload;
