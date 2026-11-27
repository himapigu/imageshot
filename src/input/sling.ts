import type { Vec2 } from '../shared/types';
import { SLING_MAX, SLING_MIN } from '../shared/constants';
import { SLING_ANCHOR } from '../physics/world';
import type { Renderer } from '../render/renderer';

const START_RADIUS = 3; // m; generous because the camera makes the sling small on phones

export function clampPull(p: Vec2): Vec2 {
  const len = Math.hypot(p.x, p.y);
  if (len <= SLING_MAX || len === 0) return { x: p.x, y: p.y };
  const k = SLING_MAX / len;
  return { x: p.x * k, y: p.y * k };
}

/** Pointer Events -> pull vector (world units, anchor -> finger). Returns a detach function. */
export function attachSling(
  canvas: HTMLCanvasElement,
  r: Renderer,
  enabled: () => boolean,
  onAim: (pull: Vec2 | null) => void,
  onRelease: (pull: Vec2) => void,
): () => void {
  canvas.style.touchAction = 'none';
  let pointerId: number | null = null;

  const worldOf = (e: PointerEvent): Vec2 => {
    const rect = canvas.getBoundingClientRect();
    return r.screenToWorld({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };
  const pullOf = (e: PointerEvent): Vec2 => {
    const w = worldOf(e);
    return clampPull({ x: w.x - SLING_ANCHOR.x, y: w.y - SLING_ANCHOR.y });
  };

  const down = (e: PointerEvent): void => {
    if (e.button !== 0 || pointerId !== null || !enabled()) return;
    const w = worldOf(e);
    if (Math.hypot(w.x - SLING_ANCHOR.x, w.y - SLING_ANCHOR.y) > START_RADIUS) return;
    pointerId = e.pointerId;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
    e.preventDefault();
    onAim(pullOf(e));
  };
  const move = (e: PointerEvent): void => {
    if (e.pointerId !== pointerId) return;
    onAim(pullOf(e));
  };
  const end = (release: boolean) => (e: PointerEvent): void => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (release && enabled()) {
      const pull = pullOf(e);
      if (Math.hypot(pull.x, pull.y) >= SLING_MIN) onRelease(pull);
    }
    onAim(null);
  };
  const up = end(true);
  const cancel = end(false);

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    if (pointerId !== null) {
      pointerId = null;
      onAim(null);
    }
  };
}
