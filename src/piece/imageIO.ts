import { MAX_IMAGE_SIDE, SPRITE_SIDE } from '../shared/constants';
import type { Mask } from '../shared/types';

/** Size that fits (w,h) within maxSide on the long side; never upscales. */
export function fitSize(w: number, h: number, maxSide: number): { width: number; height: number; scale: number } {
  const long = Math.max(w, h);
  const scale = long > maxSide ? maxSide / long : 1;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale };
}

/** Replace the alpha channel of RGBA pixels (in place) with `alpha` (one byte per pixel). */
export function applyAlpha(rgba: Uint8ClampedArray, alpha: ArrayLike<number>): void {
  const n = alpha.length;
  for (let i = 0; i < n; i++) rgba[i * 4 + 3] = alpha[i];
}

/** Nearest-neighbour resample of a 0|1 mask to (w,h), as 0/255 alpha. */
export function resampleMask(mask: Mask, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / w));
      out[y * w + x] = mask.data[sy * mask.width + sx] ? 255 : 0;
    }
  }
  return out;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** File -> EXIF-corrected canvas whose long side is at most MAX_IMAGE_SIDE. */
export async function loadImage(file: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height } = fitSize(bmp.width, bmp.height, MAX_IMAGE_SIDE);
    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, width, height);
    console.info(`[imageIO] loaded ${bmp.width}x${bmp.height} -> ${width}x${height}`);
    return canvas;
  } finally {
    bmp.close();
  }
}

/**
 * Cut `src` out with `mask` (same pixel grid as src) and encode as WebP (PNG if unsupported).
 * The full image is kept (no cropping), so `scale` = sprite px / mask px applies uniformly.
 */
export function exportSprite(src: HTMLCanvasElement, mask: Mask): { dataUrl: string; scale: number } {
  const { width, height, scale } = fitSize(src.width, src.height, SPRITE_SIDE);
  const out = makeCanvas(width, height);
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, width, height);
  const img = ctx.getImageData(0, 0, width, height);
  applyAlpha(img.data, resampleMask(mask, width, height));
  ctx.putImageData(img, 0, 0);
  let dataUrl = out.toDataURL('image/webp', 0.85);
  if (!dataUrl.startsWith('data:image/webp')) dataUrl = out.toDataURL('image/png');
  return { dataUrl, scale };
}
