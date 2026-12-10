// Renders the PNG icons from the PWA's SVGs, using the Electron that is already
// installed (no image library needed):
//   pwa/icons/icon.svg           -> pwa/icons/icon-192.png, icon-512.png
//   pwa/icons/icon-maskable.svg  -> pwa/icons/icon-maskable-192.png, icon-maskable-512.png
//   pwa/icons/icon.svg           -> desktop/build/icon.png (256x256; electron-builder
//                                   turns it into the Windows .exe icon)
//
// Run from desktop/:  npm run render-icons
// Only needed again when an SVG changes; the PNGs are committed.
//
// How: a hidden window draws each SVG onto a <canvas> of the exact pixel size and
// returns it as a PNG data URL. Drawing on a canvas (instead of taking a
// screenshot) gives exact sizes regardless of the screen's scaling.

import { app, BrowserWindow } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const iconsDirectory = fileURLToPath(new URL('../../pwa/icons/', import.meta.url));
const desktopBuildDirectory = fileURLToPath(new URL('../build/', import.meta.url));

// png: where the PNG is written; label: the path printed in the log.
const RENDERS = [
  { svg: 'icon.svg', png: iconsDirectory + 'icon-192.png', label: 'pwa/icons/icon-192.png', size: 192 },
  { svg: 'icon.svg', png: iconsDirectory + 'icon-512.png', label: 'pwa/icons/icon-512.png', size: 512 },
  { svg: 'icon-maskable.svg', png: iconsDirectory + 'icon-maskable-192.png', label: 'pwa/icons/icon-maskable-192.png', size: 192 },
  { svg: 'icon-maskable.svg', png: iconsDirectory + 'icon-maskable-512.png', label: 'pwa/icons/icon-maskable-512.png', size: 512 },
  { svg: 'icon.svg', png: desktopBuildDirectory + 'icon.png', label: 'desktop/build/icon.png', size: 256 },
];

/** Code run inside the hidden window; returns the PNG as a data URL. */
function buildDrawingCode(svgDataUrl, size) {
  return `
    new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = ${size};
        canvas.height = ${size};
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
        resolve(canvas.toDataURL('image/png'));
      };
      image.onerror = () => reject(new Error('The SVG could not be loaded.'));
      image.src = ${JSON.stringify(svgDataUrl)};
    })
  `;
}

async function renderIcons() {
  mkdirSync(desktopBuildDirectory, { recursive: true });
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await window.loadURL('about:blank');

  for (const render of RENDERS) {
    const svgText = readFileSync(iconsDirectory + render.svg, 'utf8');
    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svgText).toString('base64')}`;
    const pngDataUrl = await window.webContents.executeJavaScript(buildDrawingCode(svgDataUrl, render.size));
    const pngBase64 = pngDataUrl.slice('data:image/png;base64,'.length);
    writeFileSync(render.png, Buffer.from(pngBase64, 'base64'));
    console.log(`Wrote ${render.label} (${render.size}x${render.size})`);
  }
  window.destroy();
}

// Not "await app.whenReady()" at the top level: Electron would wait forever (see handoff §10).
app.whenReady()
  .then(renderIcons)
  .then(() => app.quit())
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
