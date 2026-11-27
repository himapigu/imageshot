import { TURN_STORAGE_KEY } from '../shared/constants';
import { button, el } from './ctx';
import type { Unmount } from './ctx';

export function mount(root: HTMLElement, ctx: { onClose(): void }): Unmount {
  let saved: { urls?: string | string[]; username?: string; credential?: string } = {};
  try {
    const raw = localStorage.getItem(TURN_STORAGE_KEY);
    if (raw) saved = JSON.parse(raw) ?? {};
  } catch {
    /* ignore */
  }
  const field = (label: string, value: string, type = 'text') => {
    const i = el('input', { class: 'input', attrs: { type, autocomplete: 'off', spellcheck: 'false' } });
    i.value = value;
    return { i, row: el('label', { class: 'field' }, [el('span', { text: label }), i]) };
  };
  const urls = Array.isArray(saved.urls) ? saved.urls.join(',') : (saved.urls ?? '');
  const u = field('TURN の URL（例: turn:example.com:3478）', urls);
  const n = field('ユーザー名', saved.username ?? '');
  const p = field('パスワード', saved.credential ?? '', 'password');
  const msg = el('p', { class: 'msg' });

  const save = () => {
    const list = u.i.value.split(',').map((s) => s.trim()).filter(Boolean);
    try {
      if (list.length === 0) {
        localStorage.removeItem(TURN_STORAGE_KEY);
        msg.textContent = 'TURN 設定を削除しました。';
      } else {
        const t: Record<string, unknown> = { urls: list.length === 1 ? list[0] : list };
        if (n.i.value) t.username = n.i.value;
        if (p.i.value) t.credential = p.i.value;
        localStorage.setItem(TURN_STORAGE_KEY, JSON.stringify(t));
        msg.textContent = '保存しました。次に部屋へ入るときから有効です。';
      }
    } catch {
      msg.textContent = '保存できませんでした（ブラウザの設定を確認してください）。';
    }
  };

  const wrap = el('div', { class: 'screen settings' }, [
    el('h2', { text: '設定' }),
    el('p', { class: 'hint', text: '同じ Wi-Fi 以外で繋がらないときは TURN サーバーを設定します。' }),
    u.row,
    n.row,
    p.row,
    el('p', { class: 'hint', text: 'この情報はこのブラウザにだけ保存されます。' }),
    button('保存', 'primary', save),
    msg,
    button('戻る', 'ghost', ctx.onClose),
  ]);
  root.append(wrap);
  return () => wrap.remove();
}
