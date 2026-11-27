import type { HostSession } from '../game/host';
import { currentPlayer } from '../game/rules';
import type { SessionView } from '../game/view';
import { attachSling } from '../input/sling';
import { Renderer } from '../render/renderer';
import { PHYS_DT } from '../shared/constants';
import type { Vec2 } from '../shared/types';
import { button, el } from './ctx';
import type { RoomCtx, Unmount } from './ctx';

const MAX_CATCHUP_STEPS = 5;

export function mount(root: HTMLElement, ctx: RoomCtx): Unmount {
  const { session, isHost, selfId } = ctx;

  const canvas = el('canvas', { class: 'game-canvas' });
  const score = el('div', { class: 'scoreboard' });
  const turn = el('div', { class: 'turn' });
  const info = el('div', { class: 'info' });
  const tray = el('div', { class: 'tray' });
  tray.hidden = true;
  const hud = el('div', { class: 'hud' }, [score, turn, info]);
  const rotate = el('div', { class: 'rotate' }, [el('p', { text: '📱 横にしてください' })]);
  const wrap = el('div', { class: 'screen game' }, [canvas, hud, tray, rotate]);
  if (isHost) wrap.append(el('div', { class: 'hostnote', text: 'ホストはこの画面を開いたままにしてください' }));
  wrap.append(button('退出', 'link leave', ctx.leave));
  root.append(wrap);

  const renderer = new Renderer(canvas);
  const onResize = () => renderer.resize();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  requestAnimationFrame(onResize);

  let aim: Vec2 | null = null;
  const detach = attachSling(
    canvas,
    renderer,
    () => {
      const v = session.view();
      return v.myTurn && v.phase === 'aiming' && !!v.activePiece;
    },
    (p) => {
      aim = p;
    },
    (pull) => session.shoot(pull),
  );

  // HUD / tray are only rebuilt when their content key changes.
  let scoreKey = '';
  let turnKey = '';
  let infoKey = '';
  let trayKey = '';

  function updateHud(v: SessionView): void {
    const st = v.state;
    if (!st) return;
    const cur = currentPlayer(st);
    const sKey = JSON.stringify([st.players, st.scores, cur]);
    if (sKey !== scoreKey) {
      scoreKey = sKey;
      score.replaceChildren(
        ...st.players.map((p) =>
          el('div', { class: `sb${p.id === cur ? ' current' : ''}${p.connected ? '' : ' gone'}${p.id === selfId ? ' me' : ''}` }, [
            el('span', { class: 'n', text: p.name }),
            el('span', { class: 'p', text: String(st.scores[p.id] ?? 0) }),
          ]),
        ),
      );
    }
    const curName = st.players.find((p) => p.id === cur)?.name ?? '';
    const t = v.myTurn
      ? v.activePiece
        ? 'あなたの番！ コマを引っ張って離そう'
        : 'あなたの番！ 下のコマを選んでね'
      : v.phase === 'flying'
        ? '飛行中…'
        : `${curName} の番`;
    if (t !== turnKey) {
      turnKey = t;
      turn.textContent = t;
    }
    const left = Math.max(0, st.shotsPerPlayer - (st.shotsTaken[selfId] ?? 0));
    const i = `${v.stage?.name ?? ''}　ステージ ${st.stageIndex + 1}/${st.stageCount}　残り ${left} 発`;
    if (i !== infoKey) {
      infoKey = i;
      info.textContent = i;
    }

    const mine = v.pieces[selfId] ?? [];
    const show = v.myTurn && v.phase === 'aiming';
    const tKey = show ? `${mine.map((p) => p.id).join(',')}|${v.activePiece?.pieceId ?? ''}` : '';
    if (tKey !== trayKey) {
      trayKey = tKey;
      tray.hidden = !show;
      tray.replaceChildren(
        ...(show
          ? mine.map((p) => {
              const b = el('button', { class: `pick${v.activePiece?.pieceId === p.id ? ' selected' : ''}`, attrs: { type: 'button', 'aria-label': 'コマを選ぶ' } }, [
                el('img', { attrs: { src: p.sprite, alt: '' } }),
              ]);
              b.addEventListener('click', () => session.select(p.id));
              return b;
            })
          : []),
      );
    }
  }

  let raf = 0;
  let last = performance.now();
  let acc = 0;
  const loop = (now: number): void => {
    raf = requestAnimationFrame(loop);
    const v = session.view();
    if (isHost) {
      acc += Math.min(now - last, 250);
      const step = PHYS_DT * 1000;
      let n = 0;
      while (acc >= step && n < MAX_CATCHUP_STEPS) {
        (session as HostSession).tick();
        acc -= step;
        n++;
      }
      if (n === MAX_CATCHUP_STEPS) acc = 0;
    }
    last = now;
    const cur = isHost ? session.view() : v;
    renderer.draw(cur, now, aim);
    updateHud(cur);
  };
  raf = requestAnimationFrame(loop);

  return () => {
    cancelAnimationFrame(raf);
    detach();
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onResize);
    wrap.remove();
  };
}
