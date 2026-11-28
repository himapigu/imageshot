import type { BodySnap, Vec2 } from '../shared/types';

export const WORLD_W = 60;
export const WORLD_H = 25;
/** Render-only camera: the part of the world that is actually used (sling at x=6, stages end near x=33). */
export const VIEW = { x0: -1, x1: 36, y0: -1, y1: 16 } as const;

export interface Transform {
  /** CSS pixels per meter. */
  scale: number;
  offsetX: number;
  /** CSS y of the ground (world y = 0). */
  groundY: number;
  toScreen(p: Vec2): Vec2;
  toWorld(p: Vec2): Vec2;
}

/**
 * Camera over VIEW (x -1..36, y -1..16 m, y up) fitted in the canvas keeping aspect, centered
 * horizontally, anchored to the bottom so there is 1 m of earth under the ground line.
 * `offsetX` is the CSS x of world x = 0. Physics is unaffected.
 */
export function makeTransform(cssW: number, cssH: number): Transform {
  const viewW = VIEW.x1 - VIEW.x0;
  const viewH = VIEW.y1 - VIEW.y0;
  const scale = Math.max(1e-6, Math.min(cssW / viewW, cssH / viewH));
  const offsetX = (cssW - viewW * scale) / 2 - VIEW.x0 * scale;
  const groundY = cssH + VIEW.y0 * scale;
  return {
    scale,
    offsetX,
    groundY,
    toScreen: (p) => ({ x: offsetX + p.x * scale, y: groundY - p.y * scale }),
    toWorld: (p) => ({ x: (p.x - offsetX) / scale, y: (groundY - p.y) / scale }),
  };
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  else if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** Interpolates a -> b by t (clamped to [0,1]); angles take the shortest path; ids absent from b are dropped. */
export function interpolate(a: BodySnap[], b: BodySnap[], t: number): BodySnap[] {
  const k = Math.min(1, Math.max(0, t));
  const prev = new Map(a.map((s) => [s[0], s] as const));
  return b.map((s) => {
    const p = prev.get(s[0]);
    if (!p) return s;
    return [s[0], p[1] + (s[1] - p[1]) * k, p[2] + (s[2] - p[2]) * k, lerpAngle(p[3], s[3], k)];
  });
}
