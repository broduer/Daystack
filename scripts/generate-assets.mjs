#!/usr/bin/env node
/**
 * Regenerates the PWA icons, favicon, and the sample receipt used by Dump.
 * Receipt text is converted to vector paths with opentype.js so it renders the
 * same on every machine, even when no system fonts are installed.
 * Run with: node scripts/generate-assets.mjs
 */
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import opentype from "opentype.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iconsDir = path.join(root, "public", "icons");
const publicDir = path.join(root, "public");
const fontsDir = path.join(root, "scripts", "fonts");

const iconSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 40 40">
  <defs>
    <radialGradient id="glow" cx="0.82" cy="0.16" r="0.62">
      <stop offset="0" stop-color="#c9f26b" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#c9f26b" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="40" height="40" fill="#090b08"/>
  <rect width="40" height="40" fill="url(#glow)"/>
  <rect x="9" y="23.5" width="22" height="7" rx="3.5" fill="#2c3324"/>
  <rect x="11.5" y="16" width="22" height="7" rx="3.5" fill="#d9dccb"/>
  <rect x="7" y="8.5" width="23" height="7" rx="3.5" fill="#c9f26b"/>
  <circle cx="32.4" cy="29.4" r="2" fill="#c9f26b"/>
</svg>
`;

function loadFont(buffer) {
  return opentype.parse(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
}

const regularBuffer = await readFile(path.join(fontsDir, "JetBrainsMono-Regular.ttf"));
const boldBuffer = await readFile(path.join(fontsDir, "JetBrainsMono-Bold.ttf"));
const fonts = { regular: loadFont(regularBuffer), bold: loadFont(boldBuffer) };

function textPath(text, x, y, options = {}) {
  const { size = 27, bold = false, anchor = "start", fill = "#20211c", letterSpacing = 0 } = options;
  const font = bold ? fonts.bold : fonts.regular;
  const width = font.getAdvanceWidth(text, size) + letterSpacing * Math.max(0, text.length - 1);
  let cursor = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  let d = "";
  for (const char of text) {
    d += `${font.getPath(char, cursor, y, size).toPathData(2)} `;
    cursor += font.getAdvanceWidth(char, size) + letterSpacing;
  }
  return `<path d="${d.trim()}" fill="${fill}"/>`;
}

function receiptMarkup() {
  const paperPath =
    "M160 92 H740 V1024 L722 1038 L704 1024 L686 1038 L668 1024 L650 1038 L632 1024 L614 1038 L596 1024 L578 1038 L560 1024 L542 1038 L524 1024 L506 1038 L488 1024 L470 1038 L452 1024 L434 1038 L416 1024 L398 1038 L380 1024 L362 1038 L344 1024 L326 1038 L308 1024 L290 1038 L272 1024 L254 1038 L236 1024 L218 1038 L200 1024 L180 1038 L160 1024 Z";
  const barcode = [];
  const widths = [4, 8, 3, 6, 3, 9, 4, 7, 3, 8, 4, 6, 3, 9, 4, 7, 3, 8, 4, 6, 3, 8, 4, 6, 3, 8, 4, 6, 3, 8, 4];
  const gaps = [6, 8, 7, 6, 9, 7, 8, 6, 9, 7, 6, 8, 7, 6, 9, 7, 8, 6, 9, 7, 6, 8, 7, 6, 9, 7, 8, 6, 9, 7];
  let barcodeX = 262;
  widths.forEach((width, index) => {
    barcode.push(`<rect x="${barcodeX}" y="928" width="${width}" height="58"/>`);
    barcodeX += width + (gaps[index] ?? 6);
  });

  const items = [
    { name: "MILK 1 L", price: "$4.50", note: "expires tomorrow", y: 382 },
    { name: "EGGS 6 CT", price: "$5.20", note: "expires in 3 days", y: 478 },
    { name: "CHICKEN BREAST 1 PACK", price: "$9.80", note: "use today", y: 574 },
    { name: "SPINACH 1 BAG", price: "$3.20", note: "expires in 2 days", y: 670 },
  ];

  return `
<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1120" viewBox="0 0 900 1120">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1b2016"/>
      <stop offset="1" stop-color="#0d0f0b"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="22" stdDeviation="24" flood-color="#000000" flood-opacity="0.55"/>
    </filter>
  </defs>
  <rect width="900" height="1120" fill="url(#bg)"/>
  <circle cx="770" cy="120" r="240" fill="#c9f26b" opacity="0.07"/>
  <g filter="url(#shadow)">
    <path d="${paperPath}" fill="#f7f4e9"/>
  </g>
  <path d="${paperPath}" fill="#f7f4e9"/>

  ${textPath("FRESH MART", 450, 172, { size: 46, bold: true, anchor: "middle", letterSpacing: 5 })}
  ${textPath("12 MARKET ST · OPEN 8–10", 450, 210, { size: 20, anchor: "middle", letterSpacing: 1, fill: "#5b5c50" })}
  <line x1="208" y1="248" x2="692" y2="248" stroke="#2b2c25" stroke-width="3" stroke-dasharray="10 8"/>
  ${textPath("GROCERY RECEIPT · TODAY", 208, 306, { size: 20, fill: "#66675c", letterSpacing: 1 })}

  ${items
    .map(
      (item) => `
    ${textPath(item.name, 208, item.y, { size: 27, bold: true })}
    ${textPath(item.price, 692, item.y, { size: 27, bold: true, anchor: "end" })}
    ${textPath(item.note, 208, item.y + 32, { size: 19, fill: "#66675c" })}
  `,
    )
    .join("")}

  <line x1="208" y1="752" x2="692" y2="752" stroke="#2b2c25" stroke-width="3" stroke-dasharray="10 8"/>
  ${textPath("TOTAL", 208, 814, { size: 34, bold: true })}
  ${textPath("$22.70", 692, 814, { size: 34, bold: true, anchor: "end" })}
  ${textPath("VISA **** 4242", 208, 858, { size: 22, fill: "#66675c" })}
  <line x1="208" y1="894" x2="692" y2="894" stroke="#2b2c25" stroke-width="3" stroke-dasharray="10 8"/>
  <g transform="translate(0 0)" fill="#20211c">${barcode.join("")}</g>
  ${textPath("THANK YOU · EAT WELL", 450, 1008, { size: 18, anchor: "middle", fill: "#66675c", letterSpacing: 1 })}
</svg>
`;
}

function makeIcoFromPng(png) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(32, 6);
  header.writeUInt8(32, 7);
  header.writeUInt8(0, 8);
  header.writeUInt8(0, 9);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, png]);
}

function splashSvg() {
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="2732" height="2732" viewBox="0 0 2732 2732">
  <defs>
    <radialGradient id="splashGlow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#c9f26b" stop-opacity="0.14"/>
      <stop offset="0.55" stop-color="#c9f26b" stop-opacity="0.03"/>
      <stop offset="1" stop-color="#c9f26b" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="2732" height="2732" fill="#080907"/>
  <circle cx="1366" cy="1366" r="980" fill="url(#splashGlow)"/>
  <g transform="translate(1046 1046) scale(16)">
    <rect x="9" y="23.5" width="22" height="7" rx="3.5" fill="#2c3324"/>
    <rect x="11.5" y="16" width="22" height="7" rx="3.5" fill="#d9dccb"/>
    <rect x="7" y="8.5" width="23" height="7" rx="3.5" fill="#c9f26b"/>
    <circle cx="32.4" cy="29.4" r="2" fill="#c9f26b"/>
  </g>
</svg>
`;
}

async function generateIosAssets(iconBuffer) {
  const assetsDir = path.join(root, "ios", "App", "App", "Assets.xcassets");
  try {
    await access(assetsDir);
  } catch {
    return;
  }
  // App Store icons must be 1024x1024 and fully opaque.
  await sharp(iconBuffer)
    .resize(1024, 1024)
    .flatten({ background: "#090b08" })
    .png()
    .toFile(path.join(assetsDir, "AppIcon.appiconset", "AppIcon-512@2x.png"));
  const splash = await sharp(Buffer.from(splashSvg())).png().toBuffer();
  for (const name of ["splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"]) {
    await writeFile(path.join(assetsDir, "Splash.imageset", name), splash);
  }
}

await mkdir(iconsDir, { recursive: true });
await writeFile(path.join(iconsDir, "icon.svg"), iconSvg.trim());
const iconBuffer = Buffer.from(iconSvg);
await sharp(iconBuffer).resize(192, 192).png().toFile(path.join(iconsDir, "icon-192.png"));
await sharp(iconBuffer).resize(512, 512).png().toFile(path.join(iconsDir, "icon-512.png"));
await sharp(iconBuffer).resize(512, 512).png().toFile(path.join(iconsDir, "icon-maskable-512.png"));
await sharp(iconBuffer).resize(180, 180).png().toFile(path.join(iconsDir, "apple-touch-icon.png"));
const fav32 = await sharp(iconBuffer).resize(32, 32).png().toBuffer();
await writeFile(path.join(publicDir, "favicon.ico"), makeIcoFromPng(fav32));
const receiptSvg = receiptMarkup();
await sharp(Buffer.from(receiptSvg)).png().toFile(path.join(publicDir, "demo-receipt.png"));
await writeFile(path.join(publicDir, "demo-receipt.svg"), receiptSvg.trim());
await generateIosAssets(iconBuffer);
console.log("Generated icons, favicon, demo receipt, and iOS assets (when ios/ exists).");
