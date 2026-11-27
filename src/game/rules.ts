import type { ScoreEvent } from '../shared/types';
import { TARGET_POINTS, BLOCK_POINTS } from '../shared/constants';

export interface PlayerInfo { id: string; name: string; connected: boolean }
export interface GameState {
  players: PlayerInfo[];
  turnOrder: string[];
  shotsPerPlayer: number;
  shotsTaken: Record<string, number>;
  scores: Record<string, number>;
  currentIndex: number;
  stageIndex: number;
  stageCount: number;
  ended: boolean;
}

export function createGame(players: PlayerInfo[], shotsPerPlayer: number, stageCount: number): GameState {
  const shotsTaken: Record<string, number> = {};
  const scores: Record<string, number> = {};
  for (const p of players) {
    shotsTaken[p.id] = 0;
    scores[p.id] = 0;
  }
  const s: GameState = {
    players: players.map((p) => ({ ...p })),
    turnOrder: players.map((p) => p.id),
    shotsPerPlayer,
    shotsTaken,
    scores,
    currentIndex: 0,
    stageIndex: 0,
    stageCount,
    ended: false,
  };
  return advance(s, 0);
}

export function currentPlayer(s: GameState): string | null {
  return s.ended ? null : (s.turnOrder[s.currentIndex] ?? null);
}

export function applyEvents(s: GameState, shooterId: string, events: ScoreEvent[]): GameState {
  let gain = 0;
  for (const e of events) gain += e.kind === 'target' ? TARGET_POINTS : BLOCK_POINTS;
  return { ...s, scores: { ...s.scores, [shooterId]: (s.scores[shooterId] ?? 0) + gain } };
}

function eligible(s: GameState, id: string): boolean {
  const p = s.players.find((q) => q.id === id);
  return !!p && p.connected && s.shotsTaken[id] < s.shotsPerPlayer;
}

// Move to the first eligible player starting `from` positions after currentIndex (cyclic); end if none.
function advance(s: GameState, from: number): GameState {
  const n = s.turnOrder.length;
  for (let k = from; k < from + n; k++) {
    const i = (s.currentIndex + k) % n;
    if (eligible(s, s.turnOrder[i])) return { ...s, currentIndex: i };
  }
  return { ...s, ended: true };
}

export function endTurn(s: GameState, targetsRemaining: number): GameState {
  if (s.ended) return s;
  const id = s.turnOrder[s.currentIndex];
  let next: GameState = { ...s, shotsTaken: { ...s.shotsTaken, [id]: s.shotsTaken[id] + 1 } };
  if (targetsRemaining === 0) {
    if (next.stageIndex + 1 >= next.stageCount) return { ...next, ended: true };
    next = { ...next, stageIndex: next.stageIndex + 1 };
  }
  return advance(next, 1);
}

export function playerLeft(s: GameState, id: string): GameState {
  if (s.ended) return s;
  const next: GameState = { ...s, players: s.players.map((p) => (p.id === id ? { ...p, connected: false } : p)) };
  // Current player (if still eligible) stays; otherwise move on without counting a shot.
  return advance(next, 0);
}
