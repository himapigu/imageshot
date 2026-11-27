import type { SessionView } from '../game/view';
import type { GameState } from '../game/rules';

/** Host may start when every player has >= 1 piece and every guest is ready. */
export function canStart(view: SessionView): boolean {
  if (view.phase !== 'lobby' || view.players.length === 0) return false;
  return view.players.every((p) => {
    if ((view.pieces[p.id]?.length ?? 0) < 1) return false;
    return p.id === view.hostId || view.readyIds.includes(p.id);
  });
}

export interface RankRow {
  id: string;
  name: string;
  score: number;
  rank: number;
}

/** Score-descending ranking; equal scores share a rank (1,1,3). Stable for ties. */
export function ranking(state: GameState): RankRow[] {
  const rows = state.players
    .map((p) => ({ id: p.id, name: p.name, score: state.scores[p.id] ?? 0, rank: 0 }))
    .sort((a, b) => b.score - a.score);
  rows.forEach((r, i) => {
    r.rank = i > 0 && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

/** Displayed (CSS px) click position -> source canvas px, clamped to the canvas. */
export function cssToCanvas(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  canvasW: number,
  canvasH: number,
): { x: number; y: number } {
  const w = rect.width || 1;
  const h = rect.height || 1;
  const x = ((clientX - rect.left) / w) * canvasW;
  const y = ((clientY - rect.top) / h) * canvasH;
  return { x: Math.min(canvasW - 1, Math.max(0, x)), y: Math.min(canvasH - 1, Math.max(0, y)) };
}

/** Parse `#room=<id>` (a-z0-9 only). */
export function parseRoomHash(hash: string): string | null {
  const m = /^#room=([a-z0-9]{4,64})$/.exec(hash);
  return m ? m[1] : null;
}
