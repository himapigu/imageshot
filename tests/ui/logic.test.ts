import { describe, expect, it } from 'vitest';
import { canStart, cssToCanvas, parseRoomHash, ranking } from '../../src/ui/logic';
import type { SessionView } from '../../src/game/view';
import type { GameState } from '../../src/game/rules';

const piece = { id: 'p', ownerId: 'x' } as never;
function view(over: Partial<SessionView>): SessionView {
  return {
    phase: 'lobby',
    players: [
      { id: 'h', name: 'H', connected: true },
      { id: 'g', name: 'G', connected: true },
    ],
    readyIds: ['h'],
    pieces: { h: [piece], g: [piece] },
    hostId: 'h',
    ...over,
  } as SessionView;
}

describe('canStart', () => {
  it('needs every guest ready', () => {
    expect(canStart(view({}))).toBe(false);
    expect(canStart(view({ readyIds: ['h', 'g'] }))).toBe(true);
  });
  it('needs a piece from everyone, including the host', () => {
    expect(canStart(view({ readyIds: ['h', 'g'], pieces: { h: [piece], g: [] } }))).toBe(false);
    expect(canStart(view({ readyIds: ['h', 'g'], pieces: { g: [piece] } }))).toBe(false);
  });
  it('is false outside the lobby', () => {
    expect(canStart(view({ readyIds: ['h', 'g'], phase: 'aiming' }))).toBe(false);
  });
});

describe('ranking', () => {
  it('sorts by score with shared ranks for ties', () => {
    const s = {
      players: [
        { id: 'a', name: 'A', connected: true },
        { id: 'b', name: 'B', connected: true },
        { id: 'c', name: 'C', connected: true },
      ],
      scores: { a: 10, b: 1000, c: 10 },
    } as unknown as GameState;
    expect(ranking(s).map((r) => [r.id, r.rank])).toEqual([['b', 1], ['a', 2], ['c', 2]]);
  });
});

describe('cssToCanvas', () => {
  const rect = { left: 10, top: 20, width: 200, height: 100 };
  it('scales displayed px to canvas px', () => {
    expect(cssToCanvas(110, 70, rect, 1000, 500)).toEqual({ x: 500, y: 250 });
  });
  it('clamps outside clicks', () => {
    expect(cssToCanvas(0, 0, rect, 1000, 500)).toEqual({ x: 0, y: 0 });
    expect(cssToCanvas(999, 999, rect, 1000, 500)).toEqual({ x: 999, y: 499 });
  });
});

describe('parseRoomHash', () => {
  it('accepts valid and rejects junk', () => {
    expect(parseRoomHash('#room=abc123def456')).toBe('abc123def456');
    expect(parseRoomHash('')).toBeNull();
    expect(parseRoomHash('#room=<x>')).toBeNull();
  });
});
