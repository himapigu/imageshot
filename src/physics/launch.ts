import type { Vec2 } from '../shared/types';
import { SLING_MAX, SLING_MIN } from '../shared/constants';

/** Full pull (SLING_MAX) reaches about x=36-40, just past the right edge of the view. */
export const LAUNCH_K = 5.5;

/** Pull vector (grip relative to anchor) -> launch impulse, or null if the pull is too small. */
export function pullToImpulse(pull: Vec2, mass: number): Vec2 | null {
  const len = Math.hypot(pull.x, pull.y);
  if (len < SLING_MIN) return null;
  const clamped = Math.min(len, SLING_MAX);
  const s = LAUNCH_K * mass * clamped / len;
  return { x: -pull.x * s, y: -pull.y * s };
}
