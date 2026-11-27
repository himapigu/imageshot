import { describe, expect, it } from 'vitest';
import { createFakeHub, flush } from '../../src/net/fakeTransport';
import { buildIceServers, newRoomId } from '../../src/net/transport';
import type { Msg } from '../../src/net/protocol';
import { ROOM_ID_LEN, TURN_STORAGE_KEY } from '../../src/shared/constants';

function setup() {
  const hub = createFakeHub();
  const got: Record<string, [Msg, string][]> = { a: [], b: [], c: [] };
  const ts = Object.fromEntries(
    ['a', 'b', 'c'].map((id) => {
      const t = hub.connect(id);
      t.onMessage((m, from) => got[id].push([m, from]));
      return [id, t];
    }),
  );
  return { hub, got, ts };
}

describe('fake transport', () => {
  it('broadcast reaches everyone except the sender', async () => {
    const { got, ts } = setup();
    ts.a.send({ t: 'hello', name: 'A' });
    await flush();
    expect(got.a).toEqual([]);
    expect(got.b).toEqual([[{ t: 'hello', name: 'A' }, 'a']]);
    expect(got.c).toEqual([[{ t: 'hello', name: 'A' }, 'a']]);
  });

  it('`to` targets exactly one node', async () => {
    const { got, ts } = setup();
    ts.a.send({ t: 'ready', ready: true }, 'c');
    await flush();
    expect(got.b).toEqual([]);
    expect(got.c).toHaveLength(1);
  });

  it('delivery is asynchronous and messages are cloned', async () => {
    const { got, ts } = setup();
    const msg: Msg = { t: 'select', pieceId: 'p1' };
    ts.a.send(msg, 'b');
    expect(got.b).toHaveLength(0);
    await flush();
    expect(got.b[0][0]).toEqual(msg);
    expect(got.b[0][0]).not.toBe(msg);
  });

  it('disconnect notifies the others and drops further sends', async () => {
    const { hub, got, ts } = setup();
    const left: string[] = [];
    ts.b.onPeerLeave((id) => left.push(id));
    ts.c.onPeerLeave((id) => left.push(id));
    hub.disconnect('a');
    ts.a.send({ t: 'hello', name: 'ghost' });
    await flush();
    expect(left.sort()).toEqual(['a', 'a']);
    expect(got.b).toEqual([]);
    ts.b.send({ t: 'hello', name: 'B' }, 'a');
    await flush();
    expect(got.a).toEqual([]);
  });

  it('late joiners and existing peers both get onPeerJoin', async () => {
    const hub = createFakeHub();
    const a = hub.connect('a');
    const b = hub.connect('b');
    const joinsA: string[] = [];
    const joinsB: string[] = [];
    a.onPeerJoin((id) => joinsA.push(id));
    b.onPeerJoin((id) => joinsB.push(id));
    await flush();
    const c = hub.connect('c');
    const joinsC: string[] = [];
    c.onPeerJoin((id) => joinsC.push(id));
    await flush();
    expect(joinsC.sort()).toEqual(['a', 'b']);
    expect(joinsA).toContain('c');
    expect(joinsB).toContain('c');
  });
});

describe('newRoomId', () => {
  it('has ROOM_ID_LEN chars of [a-z0-9] and varies', () => {
    const ids = new Set(Array.from({ length: 50 }, newRoomId));
    for (const id of ids) expect(id).toMatch(new RegExp(`^[a-z0-9]{${ROOM_ID_LEN}}$`));
    expect(ids.size).toBe(50);
  });
});

describe('buildIceServers', () => {
  const stun = { urls: 'stun:stun.l.google.com:19302' };
  it('defaults to public STUN', () => {
    expect(buildIceServers(null)).toEqual([stun]);
  });
  it('appends a valid TURN entry', () => {
    const turn = { urls: 'turn:t.example:3478', username: 'u', credential: 'c' };
    expect(buildIceServers(JSON.stringify(turn))).toEqual([stun, turn]);
  });
  it('ignores bad data', () => {
    for (const raw of ['{oops', '42', 'null', '{"urls":5}', '{}']) expect(buildIceServers(raw)).toEqual([stun]);
    expect(TURN_STORAGE_KEY).toBe('imageshot.turn');
  });
});
