import { dragForce } from '../../src/physics/drag';

const rect = (hw: number, hh: number) => [
  { x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh },
];
const mag = (v: { x: number; y: number }) => Math.hypot(v.x, v.y);

describe('dragForce', () => {
  it('broadside rod gets >5x the drag of an end-on rod', () => {
    const rod = rect(1, 0.1); // 2 x 0.2
    const broadside = dragForce(rod, { x: 0, y: 0 }, { x: 0, y: 10 }, 0.02);
    const endOn = dragForce(rod, { x: 0, y: 0 }, { x: 10, y: 0 }, 0.02);
    expect(mag(broadside.force)).toBeGreaterThan(5 * mag(endOn.force));
  });
  it('is zero at zero velocity and opposes velocity', () => {
    const z = dragForce(rect(1, 1), { x: 0, y: 0 }, { x: 0, y: 0 }, 0.02);
    expect(z.force).toEqual({ x: 0, y: 0 });
    const f = dragForce(rect(1, 1), { x: 0, y: 0 }, { x: 3, y: 0 }, 0.02);
    expect(f.force.x).toBeLessThan(0);
  });
  it('acts off-centre for an asymmetric hull (torque)', () => {
    const tri = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }];
    const f = dragForce(tri, { x: 0, y: 0 }, { x: 5, y: 0 }, 0.02);
    expect(f.point.y).toBeCloseTo(0.5);
  });
});
