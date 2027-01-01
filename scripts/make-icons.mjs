// Renders the Android launcher icons from one vector glyph. Run: node scripts/make-icons.mjs
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';
const res = 'android/app/src/main/res';
const BG = '#14181d';
const glyph = (scale) => `<g transform="translate(256 256) scale(${scale}) translate(-256 -256)" fill="none" stroke="#a8d4f0" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"><rect x="96" y="176" width="280" height="160" rx="30"/><path d="M412 230v52"/><path d="M236 206l-40 60h56l-36 64"/></g>`;
const svg = (inner, bg) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${bg ? `<rect width="512" height="512" fill="${bg}"/>` : ''}${inner}</svg>`);
const dens = { mdpi: [48, 108], hdpi: [72, 162], xhdpi: [96, 216], xxhdpi: [144, 324], xxxhdpi: [192, 432] };
for (const [d, [legacy, adaptive]] of Object.entries(dens)) {
  const dir = `${res}/mipmap-${d}`;
  await sharp(svg(glyph(1), BG)).resize(legacy, legacy).png().toFile(`${dir}/ic_launcher.png`);
  const round = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><clipPath id="c"><circle cx="256" cy="256" r="256"/></clipPath><g clip-path="url(#c)"><rect width="512" height="512" fill="${BG}"/>${glyph(1)}</g></svg>`);
  await sharp(round).resize(legacy, legacy).png().toFile(`${dir}/ic_launcher_round.png`);
  // adaptive foreground: glyph inside the 66% safe zone
  await sharp(svg(glyph(0.62), null)).resize(adaptive, adaptive).png().toFile(`${dir}/ic_launcher_foreground.png`);
}
writeFileSync(`${res}/values/ic_launcher_background.xml`, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`);
console.log('android icons written');
