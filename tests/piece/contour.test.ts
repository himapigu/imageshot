import { describe, it, expect } from 'vitest';
import { traceContour, simplify, polygonArea } from '../../src/piece/contour';
import type { Mask, Vec2 } from '../../src/shared/types';

function blank(w: number, h: number): Mask {
  return { width: w, height: h, data: new Uint8Array(w * h) };
}
function rect(m: Mask, x0: number, y0: number, w: number, h: number) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) m.data[y * m.width + x] = 1;
}
function segInter(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}
function selfIntersects(p: Vec2[]): boolean {
  const n = p.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segInter(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n])) return true;
    }
  return false;
}

describe('contour', () => {
  it('empty mask -> []', () => {
    expect(traceContour(blank(5, 5))).toEqual([]);
  });

  it('20x20 square -> 4 vertices, area 400, positive', () => {
    const m = blank(40, 40); rect(m, 5, 5, 20, 20);
    const s = simplify(traceContour(m), 1);
    expect(s.length).toBe(4);
    expect(Math.abs(polygonArea(s) - 400)).toBeLessThanOrEqual(40);
    expect(polygonArea(s)).toBeGreaterThan(0);
  });

  it('circle r=50 -> 8..40 vertices, area within 5% of pi r^2', () => {
    const m = blank(110, 110);
    for (let y = 0; y < 110; y++) for (let x = 0; x < 110; x++)
      if ((x + 0.5 - 55) ** 2 + (y + 0.5 - 55) ** 2 <= 2500) m.data[y * 110 + x] = 1;
    const s = simplify(traceContour(m), 1);
    expect(s.length).toBeGreaterThanOrEqual(8);
    expect(s.length).toBeLessThanOrEqual(40);
    expect(Math.abs(polygonArea(s) - Math.PI * 2500) / (Math.PI * 2500)).toBeLessThan(0.05);
  });

  it('thin 2x100 rod keeps >=3 vertices and positive area', () => {
    const m = blank(10, 110); rect(m, 4, 5, 2, 100);
    const s = simplify(traceContour(m), 3);
    expect(s.length).toBeGreaterThanOrEqual(3);
    expect(polygonArea(s)).toBeGreaterThan(0);
  });

  it('simplify never goes below 3 even with huge epsilon', () => {
    const m = blank(30, 30); rect(m, 2, 2, 20, 20);
    expect(simplify(traceContour(m), 1000).length).toBeGreaterThanOrEqual(3);
  });

  it('L-shape traces 6 corners, exact area, no self-intersection', () => {
    const m = blank(20, 20); rect(m, 2, 2, 4, 12); rect(m, 2, 10, 12, 4);
    const c = traceContour(m);
    expect(c.length).toBe(6);
    expect(polygonArea(c)).toBe(4 * 12 + 8 * 4);
    expect(selfIntersects(c)).toBe(false);
  });

  it('one-pixel neck stays a simple polygon', () => {
    const m = blank(30, 12);
    rect(m, 1, 1, 8, 8); rect(m, 9, 4, 6, 1); rect(m, 15, 1, 8, 8);
    const c = traceContour(m);
    expect(polygonArea(c)).toBe(64 + 6 + 64);
    expect(selfIntersects(c)).toBe(false);
    expect(selfIntersects(simplify(c, 0.5))).toBe(false);
  });

  it('diagonal-only contact is not bridged (largest 4-connected part only)', () => {
    const m = blank(10, 10); rect(m, 0, 0, 3, 3); rect(m, 3, 3, 2, 2);
    expect(polygonArea(traceContour(m))).toBe(9);
  });

  it('ignores holes: traces outer boundary only', () => {
    const m = blank(20, 20); rect(m, 2, 2, 10, 10); m.data[6 * 20 + 6] = 0;
    expect(polygonArea(traceContour(m))).toBe(100);
  });
});
