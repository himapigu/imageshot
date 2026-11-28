import { describe, expect, it } from 'vitest';
import { interpolate, makeTransform } from '../../src/render/transform';
import type { BodySnap } from '../../src/shared/types';

describe('interpolate', () => {
  it('takes the shortest angle path across +-pi', () => {
    const r = interpolate([['a', 0, 0, 3.1]], [['a', 0, 0, -3.1]], 0.5);
    expect(Math.abs(Math.abs(r[0][3]) - Math.PI)).toBeLessThan(0.1);
  });
  it('drops ids missing from b and keeps new ones as-is', () => {
    const a: BodySnap[] = [['x', 0, 0, 0], ['y', 1, 1, 0]];
    const b: BodySnap[] = [['x', 2, 4, 0], ['n', 5, 5, 1]];
    const r = interpolate(a, b, 0.5);
    expect(r.map((s) => s[0])).toEqual(['x', 'n']);
    expect(r[0]).toEqual(['x', 1, 2, 0]);
    expect(r[1]).toEqual(['n', 5, 5, 1]);
  });
  it('clamps t', () => {
    expect(interpolate([['a', 0, 0, 0]], [['a', 2, 2, 0]], 5)[0][1]).toBe(2);
    expect(interpolate([['a', 0, 0, 0]], [['a', 2, 2, 0]], -1)[0][1]).toBe(0);
  });
});

describe('makeTransform', () => {
  it('fits the used area (x -1..36, y -1..16), ground one metre above the bottom, and round-trips', () => {
    const t = makeTransform(370, 170); // 10 px/m both ways: width- and height-limited at once
    expect(t.scale).toBeCloseTo(10);
    expect(t.toScreen({ x: -1, y: 0 }).x).toBeCloseTo(0);
    expect(t.toScreen({ x: 36, y: 0 }).x).toBeCloseTo(370);
    expect(t.toScreen({ x: 0, y: 0 }).y).toBeCloseTo(160);
    expect(t.toScreen({ x: 0, y: 16 }).y).toBeCloseTo(0);
    const p = t.toWorld(t.toScreen({ x: 12.5, y: 3 }));
    expect(p.x).toBeCloseTo(12.5);
    expect(p.y).toBeCloseTo(3);
  });
  it('a phone-sized canvas gives a bigger scale than fitting the whole 60x25 world', () => {
    const t = makeTransform(667, 375);
    expect(t.scale).toBeGreaterThan(Math.min(667 / 60, 375 / 25));
    expect(t.toScreen({ x: 0, y: 0 }).y).toBeLessThan(375); // ground sits above the bottom edge
  });
  it('centers horizontally when height-limited', () => {
    const t = makeTransform(1000, 170); // 10 px/m, view is 370 wide
    expect(t.scale).toBeCloseTo(10);
    expect(t.toScreen({ x: -1, y: 0 }).x).toBeCloseTo(315);
    expect(t.toScreen({ x: 36, y: 0 }).x).toBeCloseTo(685);
  });
});
