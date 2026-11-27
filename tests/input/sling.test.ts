import { describe, expect, it } from 'vitest';
import { clampPull } from '../../src/input/sling';

describe('clampPull', () => {
  it('clamps long pulls to SLING_MAX = 3', () => {
    const p = clampPull({ x: -10, y: 0 });
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(3);
    expect(p.x).toBeCloseTo(-3);
  });
  it('keeps short pulls and handles zero', () => {
    expect(clampPull({ x: 1, y: 1 })).toEqual({ x: 1, y: 1 });
    expect(clampPull({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  });
});
