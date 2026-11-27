import { button, el } from './ctx';
import type { RoomCtx, Unmount } from './ctx';
import type { SessionView } from '../game/view';
import type { HostSession } from '../game/host';
import { ranking } from './logic';

export function mount(root: HTMLElement, ctx: RoomCtx & { view: SessionView }): Unmount {
  const wrap = el('div', { class: 'screen result' }, [el('h2', { text: '結果発表' })]);
  const list = el('ol', { class: 'ranking' });
  if (ctx.view.state) {
    for (const r of ranking(ctx.view.state)) {
      list.append(
        el('li', { class: r.id === ctx.selfId ? 'me' : '' }, [
          el('span', { class: 'rank', text: `${r.rank}位` }),
          el('span', { class: 'name', text: r.name }),
          el('span', { class: 'score', text: `${r.score}点` }),
        ]),
      );
    }
  }
  wrap.append(list);
  if (ctx.isHost) {
    wrap.append(button('もう一回', 'primary big', () => (ctx.session as HostSession).backToLobby()));
  } else {
    wrap.append(el('p', { class: 'hint', text: 'ホストが次を始めるのを待っています…' }));
  }
  wrap.append(button('退出する', 'ghost', ctx.leave));
  root.append(wrap);
  return () => wrap.remove();
}
