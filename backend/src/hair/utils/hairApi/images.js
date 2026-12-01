const fs = require("fs");
const path = require("path");

const { PUBLIC_DIR } = require("../../config/paths");

const IMAGES_ROOT = path.join(PUBLIC_DIR, "images");
const SUPPORTED_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"]);

function getImagesFromFolders() {
  if (!fs.existsSync(IMAGES_ROOT)) {
    return {};
  }

  const categoryFolders = fs
    .readdirSync(IMAGES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const images = {};

  categoryFolders.forEach((categoryName) => {
    const categoryPath = path.join(IMAGES_ROOT, categoryName);
    const files = fs
      .readdirSync(categoryPath, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .filter((fileName) => SUPPORTED_EXTENSIONS.has(path.extname(fileName).toLowerCase()))
      .sort((a, b) => a.localeCompare(b));

    images[categoryName] = files.map((fileName, index) => ({
      id: index + 1,
      title: `${categoryName} ${index + 1}`,
      url: `/images/${encodeURIComponent(categoryName)}/${encodeURIComponent(fileName)}`
    }));
  });

  return images;
}

const images = getImagesFromFolders();

module.exports = images;
