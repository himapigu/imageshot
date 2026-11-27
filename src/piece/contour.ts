import type { Mask, Vec2 } from '../shared/types';
import { largestComponent } from './mask';

/**
 * Coordinate convention: image pixel space, x right, y DOWN.
 * "CCW" here means POSITIVE signed area by the shoelace formula in these
 * coordinates (visually clockwise on screen). Task 4 flips y when converting
 * to meters, which turns this into a true CCW polygon.
 */

/** Signed shoelace area; positive = "CCW" in the convention above. */
export function polygonArea(p: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/**
 * Outer boundary of the largest 4-connected foreground component, traced along
 * pixel edges. Vertices are pixel corners (only direction changes are emitted),
 * no repeated closing point, positive signed area. Empty mask -> [].
 * Diagonal-only contacts are not bridged, so the loop follows the 4-connected region.
 */
export function traceContour(m: Mask): Vec2[] {
  const comp = largestComponent(m);
  const { width: w, height: h, data } = comp;
  let start = -1;
  for (let i = 0; i < data.length; i++) if (data[i]) { start = i; break; }
  if (start < 0) return [];

  const fg = (px: number, py: number) =>
    px >= 0 && py >= 0 && px < w && py < h && data[py * w + px] === 1;
  // pixel touching vertex (vx,vy) in diagonal direction (ox,oy), each +-1
  const pix = (vx: number, vy: number, ox: number, oy: number) =>
    fg(ox > 0 ? vx : vx - 1, oy > 0 ? vy : vy - 1);

  const sx = start % w, sy = (start / w) | 0;
  // First raster pixel: its top edge is boundary. Head east, foreground on the right (below).
  let x = sx, y = sy, dx = 1, dy = 0;
  const out: Vec2[] = [];
  for (;;) {
    x += dx; y += dy;
    const rx = -dy, ry = dx; // right-hand side in y-down coords
    const fr = pix(x, y, dx + rx, dy + ry);
    const fl = pix(x, y, dx - rx, dy - ry);
    let ndx = dx, ndy = dy;
    if (!fr) { ndx = rx; ndy = ry; }       // turn right (also resolves diagonal contact)
    else if (fl) { ndx = -rx; ndy = -ry; } // turn left
    if (ndx !== dx || ndy !== dy) out.push({ x, y });
    dx = ndx; dy = ndy;
    if (x === sx && y === sy && dx === 1 && dy === 0) break;
  }
  return out;
}

function distToLine(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b.x - a.x, vy = b.y - a.y;
  const len = Math.hypot(vx, vy);
  if (len === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(vx * (p.y - a.y) - vy * (p.x - a.x)) / len;
}

/** Iterative RDP on open chain pts[lo..hi] (inclusive); marks kept indices. */
function rdp(pts: Vec2[], lo: number, hi: number, eps: number, keep: Uint8Array): void {
  const stack: [number, number][] = [[lo, hi]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1, bd = eps;
    for (let i = a + 1; i < b; i++) {
      const d = distToLine(pts[i], pts[a], pts[b]);
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
}

/**
 * Closed-loop Ramer-Douglas-Peucker. Anchors are point 0 and the point farthest
 * from it. Never returns fewer than 3 points for input with >= 3 points: if RDP
 * collapses the loop, the points farthest from the current outline are re-added.
 */
export function simplify(points: Vec2[], epsilon: number): Vec2[] {
  const n = points.length;
  if (n <= 3) return points.slice();
  let far = 1, fd = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(points[i].x - points[0].x, points[i].y - points[0].y);
    if (d > fd) { fd = d; far = i; }
  }
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[far] = 1;
  rdp(points, 0, far, epsilon, keep);
  // second half: far..n-1 then wraps back to 0
  const ring = points.slice(far).concat(points[0]);
  const k2 = new Uint8Array(ring.length);
  rdp(ring, 0, ring.length - 1, epsilon, k2);
  for (let i = 1; i < ring.length - 1; i++) if (k2[i]) keep[far + i] = 1;

  let count = 0;
  for (let i = 0; i < n; i++) count += keep[i];
  while (count < 3) {
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (keep[i]) idx.push(i);
    let best = -1, bd = -1;
    for (let i = 0; i < n; i++) {
      if (keep[i]) continue;
      let d = Infinity;
      for (let k = 0; k < idx.length; k++) {
        d = Math.min(d, distToLine(points[i], points[idx[k]], points[idx[(k + 1) % idx.length]]));
      }
      if (d > bd) { bd = d; best = i; }
    }
    keep[best] = 1; count++;
  }
  return points.filter((_, i) => keep[i]);
}
