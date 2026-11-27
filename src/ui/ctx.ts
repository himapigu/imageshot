import type { HostSession } from '../game/host';
import type { ClientSession } from '../game/client';
import type { SessionView } from '../game/view';
import type { PieceData } from '../shared/types';

export type AnySession = HostSession | ClientSession;

export type Unmount = () => void;

export interface RoomCtx {
  session: AnySession;
  isHost: boolean;
  selfId: string;
  /** Subscribe to view updates (called after routing). Returns unsubscribe. */
  subscribe(cb: (v: SessionView) => void): () => void;
  leave(): void;
}

export interface LobbyCtx extends RoomCtx {
  inviteUrl: string;
  /** Opens the cutout overlay; resolves with the piece, or null if cancelled. */
  openCutout(canvas: HTMLCanvasElement): Promise<PieceData | null>;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; text?: string; attrs?: Record<string, string> } = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (props.class) e.className = props.class;
  if (props.text !== undefined) e.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) e.setAttribute(k, v);
  for (const c of children) e.append(c);
  return e;
}

export function button(text: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', { class: `btn ${cls}`, text, attrs: { type: 'button' } });
  b.addEventListener('click', onClick);
  return b;
}
