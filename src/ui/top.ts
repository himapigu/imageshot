import { preloadRmbg } from '../piece/segment';
import { button, el } from './ctx';
import type { Unmount } from './ctx';

const NAME_KEY = 'imageshot.name';

export function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}
function saveName(n: string): void {
  try {
    localStorage.setItem(NAME_KEY, n);
  } catch {
    /* storage unavailable */
  }
}

export interface TopCtx {
  roomId: string | null;
  message?: string;
  onCreate(name: string): void;
  onJoin(name: string): void;
  onSettings(): void;
}

export function mount(root: HTMLElement, ctx: TopCtx): Unmount {
  const wrap = el('div', { class: 'screen top' });
  const input = el('input', { class: 'input', attrs: { type: 'text', maxlength: '12', placeholder: 'なまえ', autocomplete: 'nickname' } });
  input.value = loadName();
  const err = el('p', { class: 'msg error', text: ctx.message ?? '' });
  err.hidden = !ctx.message;

  const go = (fn: (name: string) => void) => () => {
    const name = input.value.trim() || 'ゲスト';
    saveName(name);
    fn(name);
  };
  const main = ctx.roomId
    ? button('参加する', 'primary big', go(ctx.onJoin))
    : button('部屋を作る', 'primary big', go(ctx.onCreate));

  const bar = el('progress', { class: 'bar', attrs: { max: '1', value: '0' } });
  bar.hidden = true;
  const pre = el('p', { class: 'msg' });
  const preBtn = button('切り抜きモデルを先に読み込む（Wi-Fi 推奨・約 40〜90MB）', 'ghost', () => {
    preBtn.disabled = true;
    bar.hidden = false;
    pre.textContent = '読み込み中…';
    preloadRmbg((r) => {
      bar.value = r;
    }).then(
      () => {
        pre.textContent = '読み込み完了！';
      },
      () => {
        pre.textContent = '読み込みに失敗しました。通信を確認してもう一度お試しください。';
        preBtn.disabled = false;
      },
    );
  });

  wrap.append(
    el('h1', { class: 'logo', text: 'ImageShot' }),
    el('p', { class: 'lead', text: '身のまわりの物を撮って切り抜いて、みんなでパチンコ！' }),
    el('label', { class: 'field' }, [el('span', { text: 'あなたの名前' }), input]),
    el('p', { class: 'hint', text: ctx.roomId ? 'ともだちの部屋に招待されています。' : '部屋を作って、URL をともだちに送ろう。' }),
    main,
    err,
    el('div', { class: 'preload' }, [preBtn, bar, pre]),
    button('設定（TURN）', 'link', ctx.onSettings),
  );
  root.append(wrap);
  return () => wrap.remove();
}
