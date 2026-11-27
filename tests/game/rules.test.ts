import { describe, it, expect } from 'vitest';
import { createGame, currentPlayer, applyEvents, endTurn, playerLeft, type PlayerInfo } from '../../src/game/rules';

const ps = (...ids: string[]): PlayerInfo[] => ids.map((id) => ({ id, name: id, connected: true }));

describe('rules', () => {
  it('initializes state', () => {
    const s = createGame(ps('A', 'B', 'C'), 2, 3);
    expect(s.turnOrder).toEqual(['A', 'B', 'C']);
    expect(s.shotsTaken).toEqual({ A: 0, B: 0, C: 0 });
    expect(s.scores).toEqual({ A: 0, B: 0, C: 0 });
    expect(s.stageIndex).toBe(0);
    expect(s.ended).toBe(false);
    expect(currentPlayer(s)).toBe('A');
  });

  it('rotates A,B,C,A,B,C then ends after 6 turns', () => {
    let s = createGame(ps('A', 'B', 'C'), 2, 3);
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      expect(s.ended).toBe(false);
      seen.push(currentPlayer(s)!);
      s = endTurn(s, 5);
    }
    expect(seen).toEqual(['A', 'B', 'C', 'A', 'B', 'C']);
    expect(s.ended).toBe(true);
    expect(currentPlayer(s)).toBeNull();
    expect(s.shotsTaken).toEqual({ A: 2, B: 2, C: 2 });
  });

  it('scores target +1000 and block +10 for the shooter, immutably', () => {
    const s = createGame(ps('A', 'B'), 2, 1);
    const s2 = applyEvents(s, 'B', [
      { kind: 'target', id: 't1' },
      { kind: 'block', id: 'b1' },
      { kind: 'block', id: 'b2' },
    ]);
    expect(s2.scores).toEqual({ A: 0, B: 1020 });
    expect(s.scores).toEqual({ A: 0, B: 0 });
  });

  it('advances stage when no targets remain; ends on last stage', () => {
    let s = createGame(ps('A', 'B'), 5, 2);
    s = endTurn(s, 0);
    expect(s.stageIndex).toBe(1);
    expect(s.ended).toBe(false);
    s = endTurn(s, 2);
    expect(s.stageIndex).toBe(1);
    s = endTurn(s, 0);
    expect(s.ended).toBe(true);
  });

  it('skips to next player when the current one leaves, without counting a shot', () => {
    let s = createGame(ps('A', 'B', 'C'), 2, 3);
    s = endTurn(s, 5); // B's turn
    expect(currentPlayer(s)).toBe('B');
    s = playerLeft(s, 'B');
    expect(currentPlayer(s)).toBe('C');
    expect(s.shotsTaken.B).toBe(0);
    expect(s.players.find((p) => p.id === 'B')!.connected).toBe(false);
    s = endTurn(s, 5);
    expect(currentPlayer(s)).toBe('A');
    s = endTurn(s, 5);
    expect(currentPlayer(s)).toBe('C'); // B skipped
  });

  it("ignores a departed player's remaining shots for end detection", () => {
    let s = createGame(ps('A', 'B'), 1, 3);
    s = playerLeft(s, 'B'); // A's turn continues
    expect(currentPlayer(s)).toBe('A');
    s = endTurn(s, 5);
    expect(s.ended).toBe(true);
  });

  it('leaving when not your turn keeps the current player', () => {
    let s = createGame(ps('A', 'B', 'C'), 2, 3);
    s = playerLeft(s, 'C');
    expect(currentPlayer(s)).toBe('A');
  });

  it('ends when everyone leaves', () => {
    let s = createGame(ps('A', 'B'), 2, 3);
    s = playerLeft(s, 'A');
    expect(s.ended).toBe(false);
    s = playerLeft(s, 'B');
    expect(s.ended).toBe(true);
    expect(currentPlayer(s)).toBeNull();
  });
});
