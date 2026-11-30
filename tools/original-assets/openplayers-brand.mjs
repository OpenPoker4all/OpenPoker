// OpenPlayers brand raster pipeline. Sources are the owner-supplied artwork in app/src/assets/brand/:
//   openplayers-lockup.png  gold OP monogram + ivory "OpenPlayers" wordmark (horizontal lockup)
//   openplayers-mark.png    gold OP monogram above a faint wordmark (square)
// Produces the transparent header logo and the opaque 1024px icon master that brand-art.mjs fans out.
import fs from 'node:fs';
import path from 'node:path';
import { PALETTE as P, evaluateInPage, renderPng } from './render.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SRC_DIR = path.join(ROOT, 'app/src/assets/brand');
export const LOGO_PNG = path.join(ROOT, 'app/public/assets/brand/openplayers-logo.png');

/** Alpha at or below this is treated as background (removes the sources' faint specks). */
const ALPHA_FLOOR = 24;
/** Header logo height: 2x the largest CSS slot (52px) so it stays sharp on retina screens. */
const LOGO_HEIGHT = 104;
/** The square source carries the wordmark below the monogram; keep rows above this fraction only. */
const MARK_CROP_BOTTOM = 0.70;
const ICON_SIZE = 1024;
/** Monogram share of the icon's width (leaves room for the PWA maskable safe zone). */
const ICON_MARK_SCALE = 0.62;

const dataUri = (file) => `data:image/png;base64,${fs.readFileSync(path.join(SRC_DIR, file)).toString('base64')}`;

/**
 * In the page: zero sub-floor alpha, find the alpha bounding box (optionally above cropBottom),
 * and return the trimmed image scaled to targetHeight (or native size) as a PNG data URI.
 */
function trimInPage(src, floor, cropBottom, targetHeight) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('source image failed to decode'));
    img.onload = () => {
      const w = img.naturalWidth;
      const h = Math.round(img.naturalHeight * cropBottom);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, w, h);
      const px = data.data;
      let minX = w, minY = h, maxX = -1, maxY = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const a = (y * w + x) * 4 + 3;
          if (px[a] <= floor) { px[a] = 0; continue; }
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
      if (maxX < 0) { reject(new Error('source image has no opaque pixels')); return; }
      ctx.putImageData(data, 0, 0);
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      const outH = targetHeight || bh;
      const outW = Math.round(bw * (outH / bh));
      const out = document.createElement('canvas');
      out.width = outW; out.height = outH;
      const octx = out.getContext('2d');
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(c, minX, minY, bw, bh, 0, 0, outW, outH);
      resolve({ uri: out.toDataURL('image/png'), width: outW, height: outH });
    };
    img.src = src;
  });
}

const trim = (file, { cropBottom = 1, height = 0 } = {}) =>
  evaluateInPage(trimInPage, dataUri(file), ALPHA_FLOOR, cropBottom, height);

/** Write the trimmed transparent lockup used by the app header, login and nav. */
export async function renderOpenPlayersLogo(file = LOGO_PNG) {
  const { uri, width, height } = await trim('openplayers-lockup.png', { height: LOGO_HEIGHT });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(uri.split(',')[1], 'base64'));
  return { file, width, height };
}

/** Render the opaque square icon master: the gold monogram centred on the brand ink. */
export async function renderOpenPlayersIcon(file) {
  const { uri, width, height } = await trim('openplayers-mark.png', { cropBottom: MARK_CROP_BOTTOM });
  const markW = Math.round(ICON_SIZE * ICON_MARK_SCALE);
  const markH = Math.round(height * (markW / width));
  const html = `<div style="width:${ICON_SIZE}px;height:${ICON_SIZE}px;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 42%,#14201b 0%,${P.ink} 72%)">
  <img src="${uri}" width="${markW}" height="${markH}" style="display:block"></div>`;
  return renderPng(file, html, ICON_SIZE, ICON_SIZE, { opaque: true });
}
