import type { HostSession } from '../game/host';
import type { ClientSession } from '../game/client';
import type { SessionView } from '../game/view';
import { MAX_SHOTS, MIN_SHOTS } from '../game/view';
import { loadImage } from '../piece/imageIO';
import { MAX_PIECES } from '../shared/constants';
import { button, el } from './ctx';
import type { LobbyCtx, Unmount } from './ctx';
import { canStart } from './logic';

export function mount(root: HTMLElement, ctx: LobbyCtx): Unmount {
  const { session, isHost, selfId } = ctx;
  let view = session.view();
  let busy = false;
  let pendingSlot = 0;

  const status = el('p', { class: 'msg' });
  const setStatus = (t: string, error = false) => {
    status.textContent = t;
    status.className = error ? 'msg error' : 'msg';
  };

  // invite
  const urlInput = el('input', { class: 'input', attrs: { type: 'text', readonly: 'true' } });
  urlInput.value = ctx.inviteUrl;
  const copy = button('コピー', 'primary', () => {
    const fallback = () => {
      urlInput.focus();
      urlInput.select();
      setStatus('URL を選択しました。コピーしてともだちに送ってください。');
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(ctx.inviteUrl).then(() => setStatus('招待 URL をコピーしました！'), fallback);
    } else fallback();
  });

  const players = el('ul', { class: 'players' });
  const slots = el('div', { class: 'slots' });

  // hidden file inputs (created once so a re-render never detaches them mid-selection)
  const mkInput = (capture: boolean) => {
    const i = el('input', { attrs: { type: 'file', accept: 'image/*' } });
    if (capture) i.setAttribute('capture', 'environment');
    i.hidden = true;
    i.addEventListener('change', () => {
      const f = i.files?.[0];
      i.value = '';
      if (f) void handleFile(f);
    });
    return i;
  };
  const pickInput = mkInput(false);
  const camInput = mkInput(true);

  const mine = (): SessionView['pieces'][string] => session.view().pieces[selfId] ?? [];
  const setMine = (next: SessionView['pieces'][string]) => session.setMyPieces(next);

  async function handleFile(file: File): Promise<void> {
    if (busy) return;
    busy = true;
    render();
    setStatus('画像を読み込み中…');
    try {
      let canvas: HTMLCanvasElement;
      try {
        canvas = await loadImage(file);
      } catch {
        setStatus('画像を読み込めませんでした。別の写真でもう一度お試しください。', true);
        return;
      }
      setStatus('');
      const piece = await ctx.openCutout(canvas);
      if (piece) {
        const cur = [...mine()];
        if (pendingSlot < cur.length) cur[pendingSlot] = piece;
        else cur.push(piece);
        setMine(cur.slice(0, MAX_PIECES));
      }
    } catch (e) {
      console.error(e);
      setStatus('コマを作れませんでした。別の写真でお試しください。', true);
    } finally {
      busy = false;
      render();
    }
  }

  const pick = (slot: number, cam: boolean) => {
    if (busy) return;
    pendingSlot = slot;
    (cam ? camInput : pickInput).click();
  };

  // controls
  const shots = el('input', { class: 'input num', attrs: { type: 'number', min: String(MIN_SHOTS), max: String(MAX_SHOTS), inputmode: 'numeric' } });
  shots.addEventListener('change', () => {
    const n = Math.round(Number(shots.value));
    if (Number.isFinite(n)) (session as HostSession).setShots(n);
    shots.value = String(session.view().shotsPerPlayer);
  });
  const startBtn = button('開始', 'primary big', () => {
    if (!(session as HostSession).start()) setStatus('全員の準備ができていません。', true);
  });
  const readyBtn = button('準備OK', 'primary big', () => {
    const ready = session.view().readyIds.includes(selfId);
    (session as ClientSession).setReady(!ready);
  });

  const controls = el('div', { class: 'controls' });
  if (isHost) {
    controls.append(el('label', { class: 'field inline' }, [el('span', { text: '1人あたりの発射数' }), shots]), startBtn);
  } else {
    controls.append(el('p', { class: 'hint shotsinfo' }), readyBtn);
  }
  const shotsInfo = controls.querySelector<HTMLElement>('.shotsinfo');

  function render(): void {
    view = session.view();
    players.replaceChildren(
      ...view.players.map((p) => {
        const ready = p.id === view.hostId || view.readyIds.includes(p.id);
        const n = view.pieces[p.id]?.length ?? 0;
        return el('li', { class: ready ? 'ready' : '' }, [
          el('span', { class: 'name', text: p.name + (p.id === selfId ? '（あなた）' : '') + (p.id === view.hostId ? ' 👑' : '') }),
          el('span', { class: 'count', text: `コマ ${n}/${MAX_PIECES}` }),
          el('span', { class: 'badge', text: p.id === view.hostId ? 'ホスト' : ready ? '準備OK' : '準備中' }),
        ]);
      }),
    );
    if (!isHost && !view.hostId) players.replaceChildren(el('li', { text: 'ホストに接続中…' }));

    const m = view.pieces[selfId] ?? [];
    slots.replaceChildren(
      ...Array.from({ length: MAX_PIECES }, (_, i) => {
        const p = m[i];
        const thumb = el('div', { class: 'thumb' });
        if (p) thumb.append(el('img', { attrs: { src: p.sprite, alt: `コマ${i + 1}` } }));
        else thumb.textContent = `${i + 1}`;
        const actions = el('div', { class: 'actions' }, [
          button('写真を選ぶ', 'small', () => pick(i, false)),
          button('撮影する', 'small', () => pick(i, true)),
        ]);
        if (p) actions.append(button('削除', 'small danger', () => setMine(m.filter((_, j) => j !== i))));
        for (const b of actions.querySelectorAll('button')) b.disabled = busy;
        return el('div', { class: 'slot' }, [thumb, actions]);
      }),
    );

    if (isHost) {
      if (document.activeElement !== shots) shots.value = String(view.shotsPerPlayer || '');
      startBtn.disabled = busy || !canStart(view);
    } else {
      if (shotsInfo) shotsInfo.textContent = view.shotsPerPlayer ? `1人あたり ${view.shotsPerPlayer} 発` : '';
      const ready = view.readyIds.includes(selfId);
      readyBtn.textContent = ready ? '準備を取り消す' : '準備OK';
      readyBtn.classList.toggle('on', ready);
      readyBtn.disabled = busy || !view.hostId || (!ready && (view.pieces[selfId]?.length ?? 0) < 1);
    }
  }

  const unsub = ctx.subscribe(render);

  const wrap = el('div', { class: 'screen lobby' }, [
    el('div', { class: 'row between' }, [el('h2', { text: 'ロビー' }), button('退出', 'link', ctx.leave)]),
    el('section', { class: 'card' }, [
      el('h3', { text: 'ともだちを招待' }),
      el('div', { class: 'row' }, [urlInput, copy]),
    ]),
    el('section', { class: 'card' }, [el('h3', { text: '参加者' }), players]),
    el('section', { class: 'card' }, [
      el('h3', { text: 'あなたのコマ（1〜3 個）' }),
      el('p', { class: 'hint', text: '無地の背景の上に置いて撮ると綺麗に切り抜けます' }),
      slots,
    ]),
    controls,
    status,
    pickInput,
    camInput,
  ]);
  root.append(wrap);
  render();
  return () => {
    unsub();
    wrap.remove();
  };
}
