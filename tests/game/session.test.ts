import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeHub, flush } from '../../src/net/fakeTransport';
import { HostSession } from '../../src/game/host';
import { ClientSession } from '../../src/game/client';
import type { SessionView } from '../../src/game/view';
import { currentPlayer } from '../../src/game/rules';
import { stages } from '../../src/physics/stages';
import { CONNECT_TIMEOUT_MS, MAX_PLAYERS } from '../../src/shared/constants';
import type { PieceData } from '../../src/shared/types';

function piece(id: string, ownerId: string): PieceData {
  const r = [
    { x: -0.5, y: -0.5 }, { x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 },
  ];
  return {
    id, ownerId, sprite: 'data:image/webp;base64,',
    shape: { polygons: [r], hull: r, grip: { x: 0, y: 0 }, halfExtents: { x: 0.5, y: 0.5 }, metersPerPixel: 0.01, spriteCentroid: { x: 0, y: 0 } },
  };
}

const clients: ClientSession[] = [];
function track(c: ClientSession): ClientSession {
  clients.push(c);
  return c;
}

const PULL = { x: -2.5, y: -1.5 };

function setup() {
  const hub = createFakeHub();
  const host = new HostSession(hub.connect('h'), 'host');
  const g1 = track(new ClientSession(hub.connect('g1'), 'one'));
  const g2 = track(new ClientSession(hub.connect('g2'), 'two'));
  const views = new Map<string, SessionView>();
  host.on('update', (v) => views.set('h', v));
  g1.on('update', (v) => views.set('g1', v));
  g2.on('update', (v) => views.set('g2', v));
  const sessions = { h: host, g1, g2 } as const;
  return { hub, host, g1, g2, views, sessions };
}

async function startGame(s: ReturnType<typeof setup>) {
  s.host.setMyPieces([piece('hp', 'h')]);
  s.g1.setMyPieces([piece('p1', 'g1')]);
  s.g2.setMyPieces([piece('p2', 'g2')]);
  await flush();
  s.g1.setReady(true);
  s.g2.setReady(true);
  await flush();
  expect(s.host.start()).toBe(true);
  await flush();
}

async function playShot(s: ReturnType<typeof setup>, who: 'h' | 'g1' | 'g2', pieceId: string) {
  s.sessions[who].select(pieceId);
  await flush();
  s.sessions[who].shoot(PULL);
  await flush();
}

async function runUntilSettled(host: HostSession, max = 1500) {
  for (let i = 0; i < max && host.view().phase === 'flying'; i++) host.tick();
  await flush();
  expect(host.view().phase).not.toBe('flying');
}

afterEach(() => {
  for (const c of clients.splice(0)) c.leave();
  vi.useRealTimers();
});

describe('sessions', () => {
  it('lobby then start: both guests aiming with same turn order', async () => {
    const s = setup();
    await flush();
    expect(s.views.get('g1')!.players.map((p) => p.id)).toEqual(['h', 'g1', 'g2']);
    expect(s.views.get('g1')!.hostId).toBe('h');
    await startGame(s);
    const hv = s.views.get('h')!;
    for (const k of ['g1', 'g2']) {
      const v = s.views.get(k)!;
      expect(v.phase).toBe('aiming');
      expect(v.state!.turnOrder).toEqual(hv.state!.turnOrder);
      expect(v.stage).toBe(stages[0]);
      expect(v.bodies.length).toBeGreaterThan(0);
    }
    expect(hv.myTurn).toBe(true);
    expect(s.views.get('g1')!.myTurn).toBe(false);
  });

  it('start is refused until every guest is ready and has a piece', async () => {
    const s = setup();
    s.host.setMyPieces([piece('hp', 'h')]);
    s.g1.setMyPieces([piece('p1', 'g1')]);
    await flush();
    s.g1.setReady(true);
    await flush();
    expect(s.host.start()).toBe(false); // g2 not ready
    expect(s.host.view().phase).toBe('lobby');
  });

  it('ignores a shot from a player whose turn it is not', async () => {
    const s = setup();
    await startGame(s);
    s.g1.select('p1');
    await flush();
    s.g1.shoot(PULL);
    await flush();
    expect(s.host.view().phase).toBe('aiming');
    expect(s.host.view().activePiece).toBeNull();
  });

  it('ignores a tiny pull and re-select replaces the spawned piece', async () => {
    const s = setup();
    await startGame(s);
    s.host.select('hp');
    const first = s.host.view().activePiece!.bodyId;
    s.host.shoot({ x: -0.1, y: 0 });
    expect(s.host.view().phase).toBe('aiming');
    s.host.select('hp');
    await flush();
    const second = s.host.view().activePiece!.bodyId;
    expect(second).not.toBe(first);
    const ids = s.host.view().bodies.map((b) => b[0]);
    expect(ids).toContain(second);
    expect(ids).not.toContain(first);
    expect(s.views.get('g1')!.bodies.map((b) => b[0])).toEqual(ids);
  });

  it('turn holder shoots, flight settles, bodies match the host world, turn moves on', async () => {
    const s = setup();
    await startGame(s);
    await playShot(s, 'h', 'hp');
    for (let i = 0; i < 3; i++) s.host.tick();
    await flush();
    expect(s.views.get('g1')!.phase).toBe('flying');
    await runUntilSettled(s.host);
    const hostBodies = s.host.world!.snapshot();
    for (const k of ['g1', 'g2']) {
      const v = s.views.get(k)!;
      expect(v.phase).toBe('aiming');
      expect(v.bodies).toEqual(hostBodies);
      expect(currentPlayer(v.state!)).toBe('g1');
      expect(v.state!.shotsTaken.h).toBe(1);
    }
    expect(s.views.get('g1')!.myTurn).toBe(true);
    expect(s.host.view().state).toEqual(s.views.get('g1')!.state);
  });

  it('shotPieces maps the launched body on guests after settle', async () => {
    const s = setup();
    await startGame(s);
    await playShot(s, 'h', 'hp');
    await runUntilSettled(s.host);
    const bodyId = s.host.view().shotPieces && Object.keys(s.host.view().shotPieces)[0];
    expect(bodyId).toBeTruthy();
    for (const k of ['g1', 'g2']) {
      expect(s.views.get(k)!.shotPieces).toEqual({ [bodyId]: 'hp' });
    }
    expect(s.host.view().shotPieces).toEqual({ [bodyId]: 'hp' });
  });

  it('shooter disconnects mid-flight: flight settles, next player (not the one after) gets the turn', async () => {
    const s = setup();
    await startGame(s);
    await playShot(s, 'h', 'hp');
    await runUntilSettled(s.host);
    await playShot(s, 'g1', 'p1');
    for (let i = 0; i < 10; i++) s.host.tick();
    s.hub.disconnect('g1');
    await flush();
    expect(s.host.view().phase).toBe('flying');
    await runUntilSettled(s.host);
    const st = s.views.get('g2')!.state!;
    expect(s.views.get('g2')!.phase).toBe('aiming');
    expect(currentPlayer(st)).toBe('g2');
    expect(st.players.find((p) => p.id === 'g1')!.connected).toBe(false);
    expect(st.shotsTaken.g2).toBe(0);
    expect(s.views.get('g2')!.myTurn).toBe(true);
  });

  it('current player disconnects while aiming: turn moves on and the spawned piece is dropped', async () => {
    const s = setup();
    await startGame(s);
    await playShot(s, 'h', 'hp');
    await runUntilSettled(s.host);
    s.g1.select('p1');
    await flush();
    s.hub.disconnect('g1');
    await flush();
    const v = s.views.get('g2')!;
    expect(currentPlayer(v.state!)).toBe('g2');
    expect(s.host.view().activePiece).toBeNull();
    expect(s.host.view().bodies.some((b) => b[0].startsWith('shot-2'))).toBe(false);
    expect(v.activePiece).toBeNull();
    expect(v.bodies.some((b) => b[0].startsWith('shot-'))).toBe(s.host.view().bodies.some((b) => b[0].startsWith('shot-')));
    expect(v.bodies.map((b) => b[0])).toEqual(s.host.view().bodies.map((b) => b[0]));
  });

  it('a bystander leaving keeps the current shooter selection and shot valid', async () => {
    const s = setup();
    await startGame(s);
    s.host.select('hp');
    await flush();
    s.hub.disconnect('g2');
    await flush();
    expect(s.host.view().activePiece).not.toBeNull();
    expect(s.views.get('g1')!.activePiece).not.toBeNull();
    expect(s.views.get('g1')!.state!.players.find((p) => p.id === 'g2')!.connected).toBe(false);
    s.host.shoot(PULL);
    expect(s.host.view().phase).toBe('flying');
    await runUntilSettled(s.host);
    expect(currentPlayer(s.views.get('g1')!.state!)).toBe('g1');
  });

  it('guests get hostLeft when the host disconnects', async () => {
    const s = setup();
    await flush();
    const left = vi.fn();
    s.g1.on('hostLeft', left);
    s.g2.on('hostLeft', left);
    s.hub.disconnect('h');
    await flush();
    expect(left).toHaveBeenCalledTimes(2);
  });

  it('a peer connecting after start is not added', async () => {
    const s = setup();
    await startGame(s);
    const late = track(new ClientSession(s.hub.connect('late'), 'late'));
    const seen = vi.fn();
    late.on('update', seen);
    await flush();
    expect(s.host.view().players.map((p) => p.id)).toEqual(['h', 'g1', 'g2']);
    expect(seen).not.toHaveBeenCalled();
  });

  it('a late joiner is told the game is in progress; a full room says full', async () => {
    const s = setup();
    await startGame(s);
    const late = track(new ClientSession(s.hub.connect('late'), 'late'));
    const rej = vi.fn();
    late.on('rejected', rej);
    await flush();
    expect(rej).toHaveBeenCalledWith('inProgress');

    const hub = createFakeHub();
    const host = new HostSession(hub.connect('h'), 'host');
    const extra: ClientSession[] = [];
    for (let i = 0; i < MAX_PLAYERS; i++) extra.push(track(new ClientSession(hub.connect(`c${i}`), `c${i}`)));
    const fullRej = vi.fn();
    for (const c of extra) c.on('rejected', fullRej);
    await flush();
    expect(host.view().players).toHaveLength(MAX_PLAYERS);
    expect(fullRej).toHaveBeenCalledTimes(1);
    expect(fullRej).toHaveBeenCalledWith('full');
  });

  it('relays a guest piece change through the host when guest-to-guest delivery is blocked', async () => {
    const s = setup();
    s.hub.block('g1', 'g2');
    s.g1.setMyPieces([piece('p1', 'g1')]);
    await flush();
    expect(s.views.get('g2')!.pieces['g1']?.map((p) => p.id)).toEqual(['p1']);
    s.g1.setMyPieces([piece('p1b', 'g1'), piece('p1c', 'g1')]);
    await flush();
    expect(s.views.get('g2')!.pieces['g1']?.map((p) => p.id)).toEqual(['p1b', 'p1c']);
    // an emptied list is relayed too (and not credited to the host)
    s.g1.setMyPieces([]);
    await flush();
    expect(s.views.get('g2')!.pieces['g1']).toEqual([]);
    expect(s.views.get('g2')!.pieces['h']).toBeUndefined();
  });

  it('ignores malformed messages and invalid pieces without breaking the host', async () => {
    const s = setup();
    const raw = s.hub.connect('evil');
    raw.send({ t: 'hello', name: 'e' });
    await flush();
    const bad = { ...piece('bad', 'evil'), shape: { polygons: 'nope' } } as unknown as PieceData;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const m of [null, 'str', 7, { t: 'shot' }, { t: 'pieces', ownerId: 'evil', pieces: [bad, null, piece('ok', 'evil'), piece('a', 'x'), piece('b', 'x'), piece('c', 'x')] }]) {
      raw.send(m as never);
    }
    await flush();
    warn.mockRestore();
    expect(s.host.view().pieces['evil']).toHaveLength(3); // ok + a + b: bad and null dropped, capped at MAX_PIECES
    expect(s.host.view().pieces['evil'].every((p) => p.ownerId === 'evil')).toBe(true);
    expect(s.host.view().pieces['evil'].map((p) => p.id)).toEqual(['ok', 'a', 'b']);
    s.host.setShots(3);
    expect(s.host.view().shotsPerPlayer).toBe(3);
  });

  it('rejects joiners beyond MAX_PLAYERS', async () => {
    const hub = createFakeHub();
    const host = new HostSession(hub.connect('h'), 'host');
    for (let i = 0; i < MAX_PLAYERS + 1; i++) track(new ClientSession(hub.connect(`c${i}`), `c${i}`));
    await flush();
    expect(host.view().players).toHaveLength(MAX_PLAYERS);
  });

  it('a new joiner receives everyone elses pieces', async () => {
    const s = setup();
    s.host.setMyPieces([piece('hp', 'h')]);
    s.g1.setMyPieces([piece('p1', 'g1')]);
    await flush();
    const g3 = track(new ClientSession(s.hub.connect('g3'), 'three'));
    let v!: SessionView;
    g3.on('update', (x) => (v = x));
    await flush();
    expect(Object.keys(v.pieces).sort()).toEqual(['g1', 'h']);
  });

  it('plays through to the end then backToLobby resets guests to the lobby', async () => {
    const hub = createFakeHub();
    const host = new HostSession(hub.connect('h'), 'host');
    host.setShots(1);
    host.setMyPieces([piece('hp', 'h')]);
    const g = track(new ClientSession(hub.connect('g'), 'g'));
    let gv!: SessionView;
    g.on('update', (v) => (gv = v));
    g.setMyPieces([piece('pg', 'g')]);
    await flush();
    g.setReady(true);
    await flush();
    expect(gv.state).toBeNull();
    expect(host.start()).toBe(true);
    await flush();
    host.select('hp');
    host.shoot(PULL);
    await runUntilSettled(host);
    g.select('pg');
    await flush();
    g.shoot(PULL);
    await flush();
    await runUntilSettled(host);
    expect(host.view().phase).toBe('ended');
    expect(gv.phase).toBe('ended');
    host.backToLobby();
    await flush();
    expect(gv.phase).toBe('lobby');
    expect(gv.state).toBeNull();
    expect(gv.players.map((p) => p.id)).toEqual(['h', 'g']);
    expect(gv.readyIds).toEqual(['h']);
  });

  it('emits connectFailed when no lobby arrives in time', () => {
    vi.useFakeTimers();
    const hub = createFakeHub();
    const g = track(new ClientSession(hub.connect('lonely'), 'x'));
    const failed = vi.fn();
    g.on('connectFailed', failed);
    vi.advanceTimersByTime(CONNECT_TIMEOUT_MS - 1);
    expect(failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(failed).toHaveBeenCalledTimes(1);
  });
});
