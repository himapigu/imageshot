import { describe, it, expect } from 'vitest';
import { binarize, largestComponent, fillHoles, maskArea, cleanMask } from '../../src/piece/mask';
import type { Mask } from '../../src/shared/types';

function mk(w: number, h: number, on: [number, number][]): Mask {
  const data = new Uint8Array(w * h);
  for (const [x, y] of on) data[y * w + x] = 1;
  return { width: w, height: h, data };
}
function rect(m: Mask, x0: number, y0: number, w: number, h: number) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) m.data[y * m.width + x] = 1;
}

describe('binarize', () => {
  it('127 -> 0, 128 -> 1', () => {
    const m = binarize(new Uint8ClampedArray([127, 128, 0, 255]), 2, 2);
    expect(Array.from(m.data)).toEqual([0, 1, 0, 1]);
    expect(m.width).toBe(2);
    expect(m.height).toBe(2);
  });
});

describe('largestComponent', () => {
  it('keeps only the larger blob', () => {
    const m = mk(20, 10, []);
    rect(m, 0, 0, 5, 2); // 10px
    rect(m, 8, 0, 10, 3); // 30px
    const r = largestComponent(m);
    expect(maskArea(r)).toBe(30);
    expect(r.data[0]).toBe(0);
    expect(r.data[8]).toBe(1);
    expect(maskArea(m)).toBe(40); // input not mutated
  });
  it('uses 4-neighborhood', () => {
    const m = mk(3, 3, [[0, 0], [1, 1], [2, 2]]);
    expect(maskArea(largestComponent(m))).toBe(1);
  });
  it('all-zero returns all-zero', () => {
    const r = largestComponent(mk(4, 4, []));
    expect(maskArea(r)).toBe(0);
    expect(r.data.length).toBe(16);
  });
});

describe('fillHoles', () => {
  it('fills donut hole, keeps outside 0', () => {
    const m = mk(9, 9, []);
    rect(m, 2, 2, 5, 5);
    for (let y = 3; y <= 5; y++) for (let x = 3; x <= 5; x++) m.data[y * 9 + x] = 0;
    const r = fillHoles(m);
    expect(maskArea(r)).toBe(25);
    expect(r.data[0]).toBe(0);
    expect(r.data[4 * 9 + 4]).toBe(1);
    expect(maskArea(m)).toBe(16);
  });
  it('does not fill a gap open to the border', () => {
    const m = mk(5, 5, []);
    rect(m, 1, 1, 3, 3);
    m.data[1 * 5 + 2] = 0;
    m.data[0 * 5 + 2] = 0; // opening already 0
    m.data[2 * 5 + 2] = 0;
    expect(maskArea(fillHoles(m))).toBe(7);
  });
});

describe('cleanMask', () => {
  it('binarize -> largest -> fill', () => {
    const w = 12, h = 12;
    const a = new Uint8ClampedArray(w * h);
    for (let y = 1; y < 8; y++) for (let x = 1; x < 8; x++) a[y * w + x] = 255;
    a[4 * w + 4] = 0; // hole
    a[10 * w + 10] = 255; // speck
    const m = cleanMask(a, w, h);
    expect(maskArea(m)).toBe(49);
  });
});
