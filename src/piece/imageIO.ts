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

/** Pixel rectangle in mask/image space; x1,y1 exclusive. */
export interface CropRect { x0: number; y0: number; x1: number; y1: number }

/** Bounding box of the foreground plus `pad` px (clamped to the mask); the whole mask if it is empty. */
export function maskBounds(mask: Mask, pad = 2): CropRect {
  let x0 = mask.width, y0 = mask.height, x1 = -1, y1 = -1;
  for (let y = 0; y < mask.height; y++) {
    for (let x = 0; x < mask.width; x++) {
      if (!mask.data[y * mask.width + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return { x0: 0, y0: 0, x1: mask.width, y1: mask.height };
  return {
    x0: Math.max(0, x0 - pad),
    y0: Math.max(0, y0 - pad),
    x1: Math.min(mask.width, x1 + 1 + pad),
    y1: Math.min(mask.height, y1 + 1 + pad),
  };
}

/** A point given in the sprite of the uncropped image (sprite px) -> the same point in the cropped sprite. */
export function cropSpritePoint(p: { x: number; y: number }, crop: CropRect, spriteScale: number): { x: number; y: number } {
  return { x: p.x - crop.x0 * spriteScale, y: p.y - crop.y0 * spriteScale };
}

/** Nearest-neighbour resample of a 0|1 mask (or its `region`) to (w,h), as 0/255 alpha. */
export function resampleMask(mask: Mask, w: number, h: number, region?: CropRect): Uint8ClampedArray {
  const r = region ?? { x0: 0, y0: 0, x1: mask.width, y1: mask.height };
  const rw = r.x1 - r.x0, rh = r.y1 - r.y0;
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(mask.height - 1, r.y0 + Math.floor(((y + 0.5) * rh) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(mask.width - 1, r.x0 + Math.floor(((x + 0.5) * rw) / w));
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
 * Cut `src` out with `mask` (same pixel grid as src), crop to `crop`, and encode as WebP (PNG if unsupported).
 * `scale` = sprite px / mask px, uniform; the sprite's origin is the crop's top-left corner.
 */
export function exportSprite(src: HTMLCanvasElement, mask: Mask, crop: CropRect): { dataUrl: string; scale: number } {
  const cw = crop.x1 - crop.x0, ch = crop.y1 - crop.y0;
  const { width, height, scale } = fitSize(cw, ch, SPRITE_SIDE);
  const out = makeCanvas(width, height);
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, crop.x0, crop.y0, cw, ch, 0, 0, width, height);
  const img = ctx.getImageData(0, 0, width, height);
  applyAlpha(img.data, resampleMask(mask, width, height, crop));
  ctx.putImageData(img, 0, 0);
  let dataUrl = out.toDataURL('image/webp', 0.85);
  if (!dataUrl.startsWith('data:image/webp')) dataUrl = out.toDataURL('image/png');
  return { dataUrl, scale };
}
