// Rebuilds src/UnifiedMediaHub.App/Assets/app.ico and logo.png from the two SVG sources next to it.
// Offline: renders with the project's own Chromium (runtime/browsers) through worker/node_modules/playwright.
// From the repository root:  runtime\node\node.exe scripts\build-icon.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = path.join(root, 'src', 'UnifiedMediaHub.App', 'Assets');
const { chromium } = createRequire(path.join(root, 'worker', 'package.json'))('playwright');
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const smallBelow = 48; // frames under this size use the simpler, heavier drawing
const svg = (name) => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(assets, name)).toString('base64');

const browser = await chromium.launch({ executablePath: path.join(root, 'runtime', 'browsers', 'chromium-1248', 'chrome-win64', 'chrome.exe') });
const page = await browser.newPage();
const render = (name, size) => page.evaluate(async ({ url, size }) => {
    const image = new Image(); image.src = url; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0, size, size);
    return { rgba: Array.from(context.getImageData(0, 0, size, size).data), png: canvas.toDataURL('image/png').split(',')[1] };
}, { url: svg(name), size });
const frames = [];
for (const size of sizes) {
  const result = await render(size < smallBelow ? 'app-icon-small.svg' : 'app-icon.svg', size);
  frames.push({ size, rgba: Uint8Array.from(result.rgba), png: Buffer.from(result.png, 'base64') });
}
// The logo shown inside the window: the simpler drawing, large enough for high-DPI screens.
fs.writeFileSync(path.join(assets, 'logo.png'), Buffer.from((await render('app-icon-small.svg', 96)).png, 'base64'));
await browser.close();

// 256 px is stored as PNG; smaller frames as 32-bit bitmaps, which every Windows icon reader accepts.
function bitmap({ size, rgba }) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); header.writeInt32LE(size, 4); header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12); header.writeUInt16LE(32, 14); header.writeUInt32LE(size * size * 4, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = ((size - 1 - y) * size + x) * 4, to = (y * size + x) * 4;
    pixels[to] = rgba[from + 2]; pixels[to + 1] = rgba[from + 1]; pixels[to + 2] = rgba[from]; pixels[to + 3] = rgba[from + 3];
  }
  const maskRow = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskRow * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
    if (rgba[((size - 1 - y) * size + x) * 4 + 3] === 0) mask[y * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
  return Buffer.concat([header, pixels, mask]);
}
const images = frames.map((frame) => (frame.size >= 256 ? frame.png : bitmap(frame)));
const directory = Buffer.alloc(6 + 16 * frames.length);
directory.writeUInt16LE(1, 2); directory.writeUInt16LE(frames.length, 4);
let offset = directory.length;
frames.forEach((frame, index) => {
  const at = 6 + 16 * index;
  directory[at] = frame.size >= 256 ? 0 : frame.size; directory[at + 1] = frame.size >= 256 ? 0 : frame.size;
  directory.writeUInt16LE(1, at + 4); directory.writeUInt16LE(32, at + 6);
  directory.writeUInt32LE(images[index].length, at + 8); directory.writeUInt32LE(offset, at + 12);
  offset += images[index].length;
});
fs.writeFileSync(path.join(assets, 'app.ico'), Buffer.concat([directory, ...images]));
console.log('app.ico', sizes.join(','), offset, 'bytes');
if (process.argv[2]) for (const frame of frames) fs.writeFileSync(path.join(process.argv[2], `icon-${frame.size}.png`), frame.png);
