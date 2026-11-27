import { joinRoom } from 'trystero';
import type { JsonValue } from 'trystero';
import { APP_ID, ROOM_ID_LEN, TURN_STORAGE_KEY } from '../shared/constants';
import type { Msg } from './protocol';

export interface Transport {
  /** Own peer id. For the Trystero transport it is '' until `ready` resolves. */
  readonly selfId: string;
  /** Resolves once selfId is known (absent on the fake transport, which knows it immediately). */
  ready?: Promise<void>;
  send(msg: Msg, to?: string): void; // to 省略で全員
  onMessage(cb: (msg: Msg, from: string) => void): void;
  onPeerJoin(cb: (id: string) => void): void;
  onPeerLeave(cb: (id: string) => void): void;
  leave(): void;
}

const ROOM_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** ROOM_ID_LEN chars of [a-z0-9]. Rejection sampling (bytes >= 252 dropped) avoids modulo bias. */
export function newRoomId(): string {
  const limit = 256 - (256 % ROOM_CHARS.length); // 252
  let out = '';
  while (out.length < ROOM_ID_LEN) {
    const buf = new Uint8Array(ROOM_ID_LEN);
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit && out.length < ROOM_ID_LEN) out += ROOM_CHARS[b % ROOM_CHARS.length];
    }
  }
  return out;
}

/** Public STUN plus an optional TURN entry (JSON {urls, username, credential}) from storage. Bad data is ignored. */
export function buildIceServers(raw: string | null): RTCIceServer[] {
  const servers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (!raw) return servers;
  try {
    const t = JSON.parse(raw);
    const okUrls = typeof t?.urls === 'string' || (Array.isArray(t?.urls) && t.urls.every((u: unknown) => typeof u === 'string'));
    if (okUrls && (t.username === undefined || typeof t.username === 'string') && (t.credential === undefined || typeof t.credential === 'string')) {
      servers.push({ urls: t.urls, username: t.username, credential: t.credential });
    }
  } catch {
    /* ignore bad data */
  }
  return servers;
}

function readTurnRaw(): string | null {
  try {
    return localStorage.getItem(TURN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function createTrysteroTransport(roomId: string): Transport {
  const room = joinRoom({ appId: APP_ID, rtcConfig: { iceServers: buildIceServers(readTurnRaw()) } }, roomId);
  const action = room.makeAction<JsonValue>('msg');
  let selfId = '';
  const ready = room.getSelf().then((s) => {
    selfId = s.peerId;
  });
  ready.catch((e) => console.warn('[transport] getSelf failed', e));
  return {
    get selfId() {
      return selfId;
    },
    ready,
    send(msg, to) {
      action.send(msg as unknown as JsonValue, to ? { target: to } : undefined).catch((e) => console.warn('[transport] send failed', e));
    },
    onMessage(cb) {
      action.onMessage((data, ctx) => cb(data as unknown as Msg, ctx.peerId));
    },
    onPeerJoin(cb) {
      room.onPeerJoin((ctx) => cb(ctx.peerId));
    },
    onPeerLeave(cb) {
      room.onPeerLeave((ctx) => cb(ctx.peerId));
    },
    leave() {
      room.leave().catch((e) => console.warn('[transport] leave failed', e));
    },
  };
}
