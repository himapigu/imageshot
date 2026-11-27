import type { Mask, PieceData } from '../shared/types';
import { cleanMask } from './mask';
import { buildPieceShape, rectPieceShape, isMaskUsable } from './shape';
import { exportSprite } from './imageIO';

/**
 * Canvas + foreground alpha -> PieceData. `alpha === null` keeps the whole image as a rectangle.
 * The sprite keeps the full image (no crop), so mask px -> sprite px is the uniform `scale`.
 */
export function makePiece(img: HTMLCanvasElement, alpha: Uint8ClampedArray | null, ownerId: string): PieceData {
  const w = img.width, h = img.height;
  let mask: Mask | null = alpha ? cleanMask(alpha, w, h) : null;
  // Near-empty cutout: keep the whole image as a rectangle so the sprite stays visible.
  if (mask && !isMaskUsable(mask)) mask = null;
  const full: Mask = mask ?? { width: w, height: h, data: new Uint8Array(w * h).fill(1) };
  const { dataUrl, scale } = exportSprite(img, full);
  const shape = mask ? buildPieceShape(mask, scale) : rectPieceShape(w, h, scale);
  return { id: crypto.randomUUID(), ownerId, shape, sprite: dataUrl };
}
