import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.CDN_BASE_URL = 'https://cdn.test';
process.env.WELCOME_TOKENS = '50';
process.env.ADMIN_API_KEY = 'test-admin-key';
process.env.TOP_CAROUSEL_FIRST = ''; // tests must not depend on the TOP_CAROUSEL_FIRST in a developer's .env
// Same for the admin catalog: tests use the local MongoDB catalog unless a test turns the catalog source on itself.
for (const k of ['CATALOG_SOURCE_URL', 'CATALOG_SOURCE_KEY', 'CATALOG_BASE_URL', 'CATALOG_API_KEY']) process.env[k] = '';

// Small throw-away hair public folder (Beard + videos) so the /hair routes can be tested.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hair-public-'));
for (const f of [
  'images/Beard/common_image.png',
  'images/Beard/Goatee (Goatee).png',
  'videos/homeVideo/home_video1.webp',
  'images/Home/Male/Afro (Afro).png',
  'images/Home/Male/Pompadour (Pompadour).png',
  'images/Home/Women/BobCut (BobCut).png',
  'images/Home/Baby/LowFade(LowFade).png',
  'images/Home/Haircolor/Black (black).png',
  'images/Fun/Men/before_men_image.png',
  'images/Fun/Men/Spiky (blue)-Blue Spiky.png',
  'images/Fun/Women/before_women_image.png',
  'images/Fun/Women/Spiked (blonde)-Blonde Spiked.png',
  'images/Fun/Baby/before_boy_image.png',
  'images/Fun/Baby/before_girl_image.png',
  'images/Fun/Baby/CornrowBraids (pink)-Pink CornrowBraids.png',
]) {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.writeFileSync(path.join(dir, f), 'x');
}
process.env.HAIR_PUBLIC_DIR = dir;
