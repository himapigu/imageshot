import { pullToImpulse } from '../../src/physics/launch';

describe('pullToImpulse', () => {
  it('ignores tiny pulls', () => {
    expect(pullToImpulse({ x: -0.1, y: 0 }, 1)).toBeNull();
  });
  it('clamps to the max pull', () => {
    const a = pullToImpulse({ x: -10, y: 0 }, 1)!;
    const b = pullToImpulse({ x: -4, y: 0 }, 1)!; // SLING_MAX
    expect(Math.hypot(a.x, a.y)).toBeCloseTo(Math.hypot(b.x, b.y));
  });
  it('shoots opposite to the pull', () => {
    const i = pullToImpulse({ x: -1, y: -1 }, 1)!;
    expect(i.x).toBeGreaterThan(0);
    expect(i.y).toBeGreaterThan(0);
  });
});
