import './ui/style.css';
import { ClientSession } from './game/client';
import { HostSession } from './game/host';
import type { SessionView } from './game/view';
import { createTrysteroTransport, newRoomId } from './net/transport';
import type { PieceData } from './shared/types';
import type { AnySession, LobbyCtx, RoomCtx, Unmount } from './ui/ctx';
import { button, el } from './ui/ctx';
import * as cutoutScreen from './ui/cutout';
import * as gameScreen from './ui/game';
import * as lobbyScreen from './ui/lobby';
import { parseRoomHash } from './ui/logic';
import * as resultScreen from './ui/result';
import * as settingsScreen from './ui/settings';
import * as topScreen from './ui/top';
import { setWakeLock } from './ui/wakeLock';

type Screen = 'top' | 'settings' | 'connecting' | 'lobby' | 'game' | 'result';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('#app not found');

interface Room {
  session: AnySession;
  isHost: boolean;
  selfId: string;
  roomId: string;
  listeners: Set<(v: SessionView) => void>;
}

let room: Room | null = null;
let screen: Screen = 'top';
let unmount: Unmount | null = null;
let cutoutUnmount: Unmount | null = null;
let entering = 0; // token to ignore stale async room setup

function show(next: Screen, mounter: () => Unmount): void {
  unmount?.();
  screen = next;
  setWakeLock(next === 'lobby' || next === 'game' || next === 'result');
  unmount = mounter();
}

function clearHash(): void {
  history.replaceState(null, '', location.pathname + location.search);
}

let banner: HTMLElement | null = null;
function clearBanner(): void {
  banner?.remove();
  banner = null;
}

/** Dismissable notice over the current screen; the room stays open underneath. */
function showBanner(text: string, onLeave: () => void): void {
  clearBanner();
  const b = el('div', { class: 'banner' }, [
    el('p', { text }),
    el('div', { class: 'row' }, [
      button('このまま待つ', 'small', clearBanner),
      button('戻る', 'small', onLeave),
    ]),
  ]);
  document.body.append(b);
  banner = b;
}

function leaveRoom(): void {
  entering++;
  clearBanner();
  cutoutUnmount?.();
  cutoutUnmount = null;
  if (room) {
    try {
      room.session.leave();
    } catch {
      /* already gone */
    }
    if (room.isHost) clearHash();
  }
  room = null;
}

function toTop(message?: string): void {
  leaveRoom();
  show('top', () =>
    topScreen.mount(root!, {
      roomId: parseRoomHash(location.hash),
      message,
      onCreate: (name) => void enterRoom(name, true),
      onJoin: (name) => void enterRoom(name, false),
      onSettings: () => show('settings', () => settingsScreen.mount(root!, { onClose: () => toTop() })),
    }),
  );
}

function roomCtx(r: Room): RoomCtx {
  return {
    session: r.session,
    isHost: r.isHost,
    selfId: r.selfId,
    subscribe: (cb) => {
      r.listeners.add(cb);
      return () => r.listeners.delete(cb);
    },
    leave: () => toTop(),
  };
}

function openCutout(r: Room, canvas: HTMLCanvasElement): Promise<PieceData | null> {
  return new Promise((resolve) => {
    cutoutUnmount?.();
    const finish = (p: PieceData | null) => {
      cutoutUnmount?.();
      cutoutUnmount = null;
      resolve(p);
    };
    cutoutUnmount = cutoutScreen.mount(root!, { canvas, ownerId: r.selfId, onDone: finish });
  });
}

function route(r: Room, v: SessionView): void {
  const want: Screen = v.phase === 'lobby' ? 'lobby' : v.phase === 'ended' ? 'result' : 'game';
  if (screen !== want && (screen === 'lobby' || screen === 'game' || screen === 'result')) {
    cutoutUnmount?.();
    cutoutUnmount = null;
    mountRoomScreen(r, want, v);
    return;
  }
  for (const cb of [...r.listeners]) cb(v);
}

function mountRoomScreen(r: Room, s: 'lobby' | 'game' | 'result', v: SessionView): void {
  r.listeners.clear();
  const base = roomCtx(r);
  show(s, () => {
    if (s === 'lobby') {
      const ctx: LobbyCtx = {
        ...base,
        inviteUrl: `${location.origin}${location.pathname}#room=${r.roomId}`,
        openCutout: (c) => openCutout(r, c),
      };
      return lobbyScreen.mount(root!, ctx);
    }
    if (s === 'game') return gameScreen.mount(root!, base);
    return resultScreen.mount(root!, { ...base, view: v });
  });
}

async function enterRoom(name: string, host: boolean): Promise<void> {
  leaveRoom();
  const token = entering;
  const roomId = host ? newRoomId() : parseRoomHash(location.hash);
  if (!roomId) return toTop('部屋の URL が正しくありません。');
  if (host) history.replaceState(null, '', `${location.pathname}${location.search}#room=${roomId}`);

  show('connecting', () => {
    const e = el('div', { class: 'screen connecting' }, [el('p', { class: 'lead', text: '接続しています…' })]);
    root!.append(e);
    return () => e.remove();
  });

  let session: AnySession;
  let selfId: string;
  try {
    const t = createTrysteroTransport(roomId);
    session = host ? await HostSession.create(t, name) : await ClientSession.create(t, name);
    selfId = t.selfId;
  } catch (e) {
    console.error(e);
    if (token === entering) toTop('接続を始められませんでした。通信状況を確認してもう一度お試しください。');
    return;
  }
  if (token !== entering) {
    session.leave();
    return;
  }

  const r: Room = { session, isHost: host, selfId, roomId, listeners: new Set() };
  room = r;
  session.on('update', (v) => {
    if (room !== r) return;
    if (v.hostId) clearBanner(); // the host showed up after all
    route(r, v);
  });
  if (session instanceof ClientSession) {
    session.on('hostLeft', () => {
      // A dropped link to the host looks the same as the host leaving.
      if (room === r) toTop('ホストとの接続が切れました');
    });
    session.on('rejected', (reason) => {
      if (room === r) toTop(reason === 'full' ? '部屋が満員です' : 'ゲームが進行中です。終わるまで待ってね');
    });
    session.on('connectFailed', () => {
      if (room === r) showBanner('接続できませんでした。同じ Wi-Fi か自宅の Wi-Fi で試してください', () => toTop());
    });
  }
  mountRoomScreen(r, 'lobby', session.view());
}

// A pasted invite link only changes the hash: refresh the top screen so it offers 参加する.
window.addEventListener('hashchange', () => {
  if (screen === 'top') toTop();
});

toTop();
