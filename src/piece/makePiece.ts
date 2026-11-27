import type { Mask, PieceData } from '../shared/types';
import { cleanMask } from './mask';
import { buildPieceShape, rectPieceShape } from './shape';
import { exportSprite } from './imageIO';

/**
 * Canvas + foreground alpha -> PieceData. `alpha === null` keeps the whole image as a rectangle.
 * The sprite keeps the full image (no crop), so mask px -> sprite px is the uniform `scale`.
 */
export function makePiece(img: HTMLCanvasElement, alpha: Uint8ClampedArray | null, ownerId: string): PieceData {
  const w = img.width, h = img.height;
  const mask: Mask = alpha
    ? cleanMask(alpha, w, h)
    : { width: w, height: h, data: new Uint8Array(w * h).fill(1) };
  const { dataUrl, scale } = exportSprite(img, mask);
  const shape = alpha ? buildPieceShape(mask, scale) : rectPieceShape(w, h, scale);
  return { id: crypto.randomUUID(), ownerId, shape, sprite: dataUrl };
}
