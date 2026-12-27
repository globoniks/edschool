/**
 * Home-screen icons for the Android and iOS apps. Run after changing the logo:
 *
 *   npm run app:icons
 *
 * For a dedicated school app, pass that school's square logo and a background:
 *
 *   npm run app:icons -- path/to/logo.png "#0b5d3a"
 */
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const res = path.join(root, 'android/app/src/main/res');
const iosAssets = path.join(root, 'ios/App/App/Assets.xcassets');
const [logoPath, background = '#000666'] = process.argv.slice(2);

const transparent = { r: 0, g: 0, b: 0, alpha: 0 };

/** The bare mark: a supplied logo, or the maskable brand logo without its tile. */
const mark = logoPath
  ? fs.readFileSync(path.resolve(logoPath))
  : Buffer.from(
      fs
        .readFileSync(path.join(root, 'public/brand/logo-maskable.svg'), 'utf8')
        .replace(/<rect[^>]*\/>/, '')
        // Crop to the mark itself, so both kinds of logo are sized the same way.
        .replace(/viewBox="[^"]*"/, 'viewBox="16 16 32 32"')
    );

/** The mark centred on a square canvas, `ratio` of its width. */
async function icon(size, ratio, bg = background) {
  const inner = Math.round(size * ratio);
  const input = await sharp(mark, logoPath ? {} : { density: 1200 })
    .resize(inner, inner, { fit: 'contain', background: transparent })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: bg } })
    .composite([{ input, gravity: 'centre' }])
    .png();
}

const rounded = (size, radius) =>
  Buffer.from(`<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}"/></svg>`);

async function masked(size, radius, file) {
  const square = await (await icon(size, 0.68)).toBuffer();
  await sharp(square).composite([{ input: rounded(size, radius), blend: 'dest-in' }]).png().toFile(file);
}

async function main() {
  for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    const dir = path.join(res, `mipmap-${density}`);
    // Android masks the 108dp layer down to 72dp, and only its middle 66dp is always visible.
    await (await icon(108 * scale, 0.46, transparent)).toFile(path.join(dir, 'ic_launcher_foreground.png'));
    await masked(48 * scale, 10 * scale, path.join(dir, 'ic_launcher.png'));
    await masked(48 * scale, 24 * scale, path.join(dir, 'ic_launcher_round.png'));
  }
  fs.writeFileSync(
    path.join(res, 'values/ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${background}</color>\n</resources>\n`
  );

  // The App Store rejects icons with an alpha channel.
  await (await icon(1024, 0.68)).flatten({ background }).removeAlpha()
    .toFile(path.join(iosAssets, 'AppIcon.appiconset/AppIcon-512@2x.png'));
  const splash = await (await icon(2732, 0.16)).flatten({ background }).removeAlpha().toBuffer();
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    fs.writeFileSync(path.join(iosAssets, 'Splash.imageset', name), splash);
  }
  console.log('App icons written for Android and iOS.');
}

main().catch((error) => {
  console.error('Icon generation failed:', error);
  process.exit(1);
});
