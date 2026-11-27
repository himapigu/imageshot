import type { Mask, PieceData } from '../shared/types';
import { cleanMask } from './mask';
import { buildPieceShape, rectPieceShape, isMaskUsable } from './shape';
import { cropSpritePoint, exportSprite, maskBounds } from './imageIO';
import type { CropRect } from './imageIO';

export interface MadePiece {
  piece: PieceData;
  /** Region of the source canvas the sprite shows (its top-left is the sprite origin). */
  crop: CropRect;
  /** Sprite px per source canvas px. */
  spriteScale: number;
}

/**
 * Canvas + foreground alpha -> PieceData. `alpha === null` keeps the whole image as a rectangle.
 * The sprite is cropped to the mask's bounding box, so mask px -> sprite px is the uniform `spriteScale`
 * minus the crop origin.
 */
export function makePieceDetailed(img: HTMLCanvasElement, alpha: Uint8ClampedArray | null, ownerId: string): MadePiece {
  const w = img.width, h = img.height;
  let mask: Mask | null = alpha ? cleanMask(alpha, w, h) : null;
  // Near-empty cutout: keep the whole image as a rectangle so the sprite stays visible.
  if (mask && !isMaskUsable(mask)) mask = null;
  const full: Mask = mask ?? { width: w, height: h, data: new Uint8Array(w * h).fill(1) };
  const crop = mask ? maskBounds(mask) : { x0: 0, y0: 0, x1: w, y1: h };
  const { dataUrl, scale } = exportSprite(img, full, crop);
  const shape = mask ? buildPieceShape(mask, scale) : rectPieceShape(w, h, scale);
  shape.spriteCentroid = cropSpritePoint(shape.spriteCentroid, crop, scale);
  return { piece: { id: crypto.randomUUID(), ownerId, shape, sprite: dataUrl }, crop, spriteScale: scale };
}

export function makePiece(img: HTMLCanvasElement, alpha: Uint8ClampedArray | null, ownerId: string): PieceData {
  return makePieceDetailed(img, alpha, ownerId).piece;
}
