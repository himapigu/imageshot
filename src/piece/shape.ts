import decomp from 'poly-decomp';
import type { Mask, PieceShape, Polygon, Vec2 } from '../shared/types';
import { MAX_POLY_VERTS, PIECE_AREA } from '../shared/constants';
import { maskArea } from './mask';
import { polygonArea, simplify, traceContour } from './contour';

/*
 * Coordinates: contour comes in mask pixels (y DOWN). We convert to meters with
 * y flipped to y-UP (physics convention): xm = px*scale, ym = -py*scale, then
 * force CCW (positive area) in y-up before decomposition. All output geometry
 * (polygons, hull, grip, halfExtents) is relative to the centroid, in meters, y-up.
 */

const MIN_PIECE_AREA = 1e-4;
export const MIN_MASK_FRACTION = 0.01;

/** True if the mask has enough foreground to build a real shape (else callers fall back to a rectangle). */
export function isMaskUsable(mask: Mask): boolean {
  const total = mask.width * mask.height;
  return total > 0 && maskArea(mask) >= total * MIN_MASK_FRACTION;
}

type Pt = [number, number];

const area2 = (p: Pt[]): number => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
};

/** Andrew monotone chain. Returns CCW (positive area for y-up points), no collinear points. */
export function convexHull(p: Vec2[]): Polygon {
  const pts = p.map(q => ({ x: q.x, y: q.y })).sort((a, b) => a.x - b.x || a.y - b.y);
  const uniq = pts.filter((q, i) => i === 0 || q.x !== pts[i - 1].x || q.y !== pts[i - 1].y);
  if (uniq.length < 3) return uniq;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Vec2[] = [];
  for (const q of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Vec2[] = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const q = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

/** Split a convex polygon with >MAX_POLY_VERTS vertices into convex fan pieces from vertex 0. */
export function fanSplit(p: Pt[]): Pt[][] {
  if (p.length <= MAX_POLY_VERTS) return [p];
  const out: Pt[][] = [];
  const step = MAX_POLY_VERTS - 1; // each piece: v0 + up to 7 consecutive vertices
  for (let i = 1; i < p.length - 1; i += step - 1) {
    const piece: Pt[] = [p[0]];
    for (let j = i; j <= Math.min(i + step - 1, p.length - 1); j++) piece.push(p[j]);
    if (piece.length >= 3) out.push(piece);
  }
  return out;
}

function finish(pieces: Pt[][], scale: number, spriteScale: number): PieceShape | null {
  const valid = pieces.filter(q => q.length >= 3 && area2(q) >= MIN_PIECE_AREA);
  if (valid.length === 0) return null;
  let cx = 0, cy = 0, atot = 0;
  for (const q of valid) {
    for (let i = 0; i < q.length; i++) {
      const a = q[i], b = q[(i + 1) % q.length];
      const cr = a[0] * b[1] - b[0] * a[1];
      cx += (a[0] + b[0]) * cr; cy += (a[1] + b[1]) * cr; atot += cr / 2;
    }
  }
  if (!(atot > 0)) return null;
  cx /= 6 * atot; cy /= 6 * atot;
  const polygons: Polygon[] = valid.map(q => q.map(([x, y]) => ({ x: x - cx, y: y - cy })));
  const all = polygons.flat();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const v of all) {
    minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
  }
  return {
    polygons,
    hull: convexHull(all),
    grip: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    halfExtents: { x: (maxX - minX) / 2, y: (maxY - minY) / 2 },
    metersPerPixel: scale / spriteScale,
    // centroid in mask px (y down) -> sprite px
    spriteCentroid: { x: (cx / scale) * spriteScale, y: (-cy / scale) * spriteScale },
  };
}

/** Fallback: a w x h (mask px) rectangle normalized to PIECE_AREA. */
export function rectPieceShape(w: number, h: number, spriteScale: number): PieceShape {
  const W = w > 0 ? w : 1, H = h > 0 ? h : 1;
  const scale = Math.sqrt(PIECE_AREA / (W * H));
  const hx = (W * scale) / 2, hy = (H * scale) / 2;
  const poly: Polygon = [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }];
  return {
    polygons: [poly],
    hull: poly.map(v => ({ ...v })),
    grip: { x: 0, y: 0 },
    halfExtents: { x: hx, y: hy },
    metersPerPixel: scale / spriteScale,
    spriteCentroid: { x: (W / 2) * spriteScale, y: (H / 2) * spriteScale },
  };
}

/** Pixel contour (y down) -> meter points (y up), CCW. */
function toMeters(contour: Vec2[], scale: number): Pt[] {
  const pts: Pt[] = contour.map(v => [v.x * scale, -v.y * scale]);
  if (area2(pts) < 0) pts.reverse();
  return pts;
}

function decompose(pts: Pt[]): Pt[][] {
  const poly = pts.map(p => [p[0], p[1]] as Pt);
  decomp.makeCCW(poly);
  const parts: Pt[][] = decomp.quickDecomp(poly) ?? [];
  return parts.flatMap(part => fanSplit(part as Pt[]));
}

/** Convex hull of the pixel contour as a single shape, normalized by the HULL's area. */
export function hullFallbackShape(contour: Vec2[], spriteScale: number): PieceShape | null {
  const hullPx = convexHull(contour);
  const a = Math.abs(polygonArea(hullPx));
  if (hullPx.length < 3 || !(a > 0)) return null;
  const scale = Math.sqrt(PIECE_AREA / a);
  const hull = convexHull(toMeters(hullPx, scale).map(([x, y]) => ({ x, y })));
  return finish(fanSplit(hull.map(v => [v.x, v.y] as Pt)), scale, spriteScale);
}

export function buildPieceShape(mask: Mask, spriteScale: number): PieceShape {
  const fallback = () => rectPieceShape(mask.width, mask.height, spriteScale);
  try {
    if (!isMaskUsable(mask)) return fallback();
    const contour = traceContour(mask);
    if (contour.length < 3) return fallback();

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const v of contour) {
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const diag = Math.hypot(maxX - minX, maxY - minY);
    let eps = Math.max(1.5, 0.01 * diag);

    // simplify can self-intersect at necks: retry with smaller epsilon.
    let simp: Vec2[] | null = null;
    for (let i = 0; i < 4; i++, eps /= 2) {
      const s = simplify(contour, eps);
      if (s.length >= 3 && Math.abs(polygonArea(s)) > 0 && decomp.isSimple(s.map(v => [v.x, v.y]))) { simp = s; break; }
    }

    let result: PieceShape | null = null;
    if (simp) {
      const scale = Math.sqrt(PIECE_AREA / Math.abs(polygonArea(simp)));
      result = finish(decompose(toMeters(simp, scale)), scale, spriteScale);
    } else {
      result = hullFallbackShape(contour, spriteScale);
    }
    return result ?? fallback();
  } catch (e) {
    console.warn('buildPieceShape fallback', e);
    return fallback();
  }
}
