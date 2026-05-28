const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const svgPath = path.join(__dirname, '..', 'assets', 'icon-128.svg');
const outDir = path.join(__dirname, '..', 'assets');
const sizes = [16, 48, 128];

(async () => {
  try {
    const svg = fs.readFileSync(svgPath);
    for (const s of sizes) {
      const out = path.join(outDir, `icon-${s}.png`);
      await sharp(svg)
        .resize(s, s, { fit: 'contain' })
        .png({ quality: 100 })
        .toFile(out);
      console.log('wrote', out);
    }
    console.log('Done');
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
})();
