import type { Vec2 } from '../shared/types';

export const DRAG_K = 0.015;

/**
 * Shape-dependent quadratic air drag. `w` is the hull's projected width on the axis
 * perpendicular to the velocity; force = -k * w * |v| * v. The force acts at the centroid
 * of the projection interval's midpoint line, so asymmetric hulls get torque.
 */
export function dragForce(
  hullWorld: Vec2[], centroidWorld: Vec2, vel: Vec2, k: number,
): { force: Vec2; point: Vec2 } {
  const speed = Math.hypot(vel.x, vel.y);
  if (speed < 1e-3 || hullWorld.length === 0) return { force: { x: 0, y: 0 }, point: { ...centroidWorld } };
  const nx = -vel.y / speed, ny = vel.x / speed; // unit normal to velocity
  let lo = Infinity, hi = -Infinity;
  for (const p of hullWorld) {
    const d = (p.x - centroidWorld.x) * nx + (p.y - centroidWorld.y) * ny;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  const w = hi - lo, mid = (lo + hi) / 2;
  const s = -k * w * speed;
  return {
    force: { x: s * vel.x, y: s * vel.y },
    point: { x: centroidWorld.x + nx * mid, y: centroidWorld.y + ny * mid },
  };
}
