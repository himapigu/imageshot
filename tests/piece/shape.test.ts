import { describe, it, expect } from 'vitest';
import { buildPieceShape, rectPieceShape, convexHull, fanSplit, hullFallbackShape } from '../../src/piece/shape';
import { PIECE_AREA } from '../../src/shared/constants';
import type { Mask, PieceShape, Vec2 } from '../../src/shared/types';

function blank(w: number, h: number): Mask {
  return { width: w, height: h, data: new Uint8Array(w * h) };
}
function rect(m: Mask, x0: number, y0: number, w: number, h: number) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) m.data[y * m.width + x] = 1;
}
const area = (p: Vec2[]) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a.x * b.y - b.x * a.y; }
  return s / 2;
};
const total = (s: PieceShape) => s.polygons.reduce((t, p) => t + area(p), 0);
function isConvex(p: Vec2[]) {
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < -1e-9) return false;
  }
  return true;
}
function checkValid(s: PieceShape) {
  expect(s.polygons.length).toBeGreaterThan(0);
  for (const p of s.polygons) {
    expect(p.length).toBeGreaterThanOrEqual(3);
    expect(p.length).toBeLessThanOrEqual(8);
    expect(area(p)).toBeGreaterThan(1e-4);
    expect(isConvex(p)).toBe(true);
  }
}
const square = () => { const m = blank(40, 40); rect(m, 5, 5, 30, 30); return m; };
const lShape = () => { const m = blank(40, 40); rect(m, 5, 5, 10, 30); rect(m, 5, 25, 30, 10); return m; };

describe('buildPieceShape', () => {
  it('square: area ~ PIECE_AREA, grip ~ 0', () => {
    const s = buildPieceShape(square(), 2);
    expect(total(s)).toBeGreaterThan(PIECE_AREA * 0.98);
    expect(total(s)).toBeLessThan(PIECE_AREA * 1.02);
    expect(Math.hypot(s.grip.x, s.grip.y)).toBeLessThan(0.01);
    checkValid(s);
  });

  it('L shape: grip offset from centroid, valid pieces', () => {
    const s = buildPieceShape(lShape(), 1);
    expect(Math.hypot(s.grip.x, s.grip.y)).toBeGreaterThan(0.05);
    expect(s.polygons.length).toBeGreaterThan(1);
    checkValid(s);
  });

  it('all polygons are CCW in y-up (positive area)', () => {
    for (const m of [square(), lShape()]) {
      const s = buildPieceShape(m, 1);
      for (const p of s.polygons) expect(area(p)).toBeGreaterThan(0);
      expect(area(s.hull)).toBeGreaterThan(0);
    }
  });

  it('centroid is at the origin (area-weighted)', () => {
    const s = buildPieceShape(lShape(), 1);
    let cx = 0, cy = 0, a = 0;
    for (const p of s.polygons) {
      for (let i = 0; i < p.length; i++) {
        const u = p[i], v = p[(i + 1) % p.length];
        const cr = u.x * v.y - v.x * u.y;
        cx += (u.x + v.x) * cr; cy += (u.y + v.y) * cr; a += cr / 2;
      }
    }
    expect(cx / (6 * a)).toBeCloseTo(0, 6);
    expect(cy / (6 * a)).toBeCloseTo(0, 6);
  });

  it('empty and 1-pixel masks give a rect fallback without throwing', () => {
    const e = buildPieceShape(blank(30, 20), 1);
    expect(total(e)).toBeGreaterThan(PIECE_AREA * 0.98);
    expect(total(e)).toBeLessThan(PIECE_AREA * 1.02);
    const one = blank(30, 30); one.data[5 * 30 + 5] = 1;
    const o = buildPieceShape(one, 1);
    expect(total(o)).toBeGreaterThan(PIECE_AREA * 0.98);
    expect(total(o)).toBeLessThan(PIECE_AREA * 1.02);
    checkValid(e); checkValid(o);
  });

  it('thin bar gives at least one valid piece', () => {
    const m = blank(100, 100); rect(m, 5, 50, 90, 2);
    const s = buildPieceShape(m, 1);
    checkValid(s);
  });

  it('4x area same shape -> same total area', () => {
    const a = buildPieceShape(square(), 1);
    const big = blank(80, 80); rect(big, 10, 10, 60, 60);
    const b = buildPieceShape(big, 1);
    expect(Math.abs(total(b) / total(a) - 1)).toBeLessThan(0.02);
  });

  it('sprite scale: metersPerPixel and spriteCentroid', () => {
    const s = buildPieceShape(square(), 2);
    expect(s.spriteCentroid.x).toBeCloseTo(40, 0);
    expect(s.spriteCentroid.y).toBeCloseTo(40, 0);
    expect(s.metersPerPixel).toBeCloseTo(Math.sqrt(PIECE_AREA / 900) / 2, 6);
  });

  it('complex blob never throws and yields valid pieces (<=8 verts)', () => {
    const m = blank(120, 120);
    for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) {
      const dx = x - 60, dy = y - 60, r = Math.hypot(dx, dy), t = Math.atan2(dy, dx);
      if (r < 40 + 15 * Math.sin(7 * t)) m.data[y * 120 + x] = 1;
    }
    const s = buildPieceShape(m, 1);
    checkValid(s);
  });
});

describe('rectPieceShape / convexHull', () => {
  it('rect: area PIECE_AREA, one 4-vertex CCW polygon', () => {
    const s = rectPieceShape(200, 100, 1);
    expect(s.polygons).toHaveLength(1);
    expect(s.polygons[0]).toHaveLength(4);
    expect(area(s.polygons[0])).toBeGreaterThan(0);
    expect(total(s)).toBeCloseTo(PIECE_AREA, 6);
    expect(s.grip).toEqual({ x: 0, y: 0 });
  });
  it('hull of a square with interior point', () => {
    const h = convexHull([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 1, y: 1 }]);
    expect(h).toHaveLength(4);
    expect(area(h)).toBeCloseTo(4, 9);
  });
});

describe('fan split and hull fallback', () => {
  const circle = (n: number): [number, number][] =>
    Array.from({ length: n }, (_, i) => [Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n)]);
  it('fanSplit: 30-gon -> pieces <=8 verts, convex, area preserved', () => {
    const poly = circle(30);
    const parts = fanSplit(poly);
    expect(parts.length).toBeGreaterThan(1);
    let sum = 0;
    for (const p of parts) {
      const q = p.map(([x, y]) => ({ x, y }));
      expect(q.length).toBeLessThanOrEqual(8);
      expect(q.length).toBeGreaterThanOrEqual(3);
      expect(isConvex(q)).toBe(true);
      sum += area(q);
    }
    expect(sum).toBeCloseTo(area(poly.map(([x, y]) => ({ x, y }))), 9);
  });
  it('hullFallbackShape: area ~ PIECE_AREA, valid pieces', () => {
    const c = Array.from({ length: 40 }, (_, i) => ({
      x: 50 + 40 * Math.cos((2 * Math.PI * i) / 40), y: 50 - 20 * Math.sin((2 * Math.PI * i) / 40) }));
    const s = hullFallbackShape(c, 1)!;
    expect(Math.abs(total(s) / PIECE_AREA - 1)).toBeLessThan(0.02);
    checkValid(s);
  });
});
