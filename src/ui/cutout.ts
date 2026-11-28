import { removeBackground, rmbgNeedsDownload, segmentWithPoints, setModelProgress } from '../piece/segment';
import { makePiece, makePieceDetailed } from '../piece/makePiece';
import type { MadePiece } from '../piece/makePiece';
import type { PieceData } from '../shared/types';
import { button, el } from './ctx';
import type { Unmount } from './ctx';
import { cssToCanvas } from './logic';

export interface CutoutCtx {
  canvas: HTMLCanvasElement;
  ownerId: string;
  onDone(piece: PieceData | null): void;
}

type Point = { x: number; y: number; label: 0 | 1 };

export function mount(root: HTMLElement, ctx: CutoutCtx): Unmount {
  const src = ctx.canvas;
  const W = src.width;
  const H = src.height;

  let alpha: Uint8ClampedArray | null = null;
  let preview: MadePiece | null = null;
  let busy = false;
  let pointMode = false;
  let include: 0 | 1 = 1;
  let points: Point[] = [];
  let disposed = false;

  const view = el('canvas', { class: 'cutout-canvas' });
  view.width = W;
  view.height = H;
  const vctx = view.getContext('2d')!;
  const tmp = document.createElement('canvas');
  tmp.width = W;
  tmp.height = H;

  const bar = el('progress', { class: 'bar', attrs: { max: '1', value: '0' } });
  bar.hidden = true;
  const msg = el('p', { class: 'msg' });
  const setMsg = (t: string, error = false) => {
    msg.textContent = t;
    msg.className = error ? 'msg error' : 'msg';
  };

  function draw(): void {
    vctx.clearRect(0, 0, W, H);
    if (alpha) {
      // checker-ish backdrop so the cut edge is visible, then the cutout
      vctx.fillStyle = '#e8e8e8';
      vctx.fillRect(0, 0, W, H);
      const t = tmp.getContext('2d')!;
      t.drawImage(src, 0, 0);
      const img = t.getImageData(0, 0, W, H);
      for (let i = 0; i < alpha.length; i++) img.data[i * 4 + 3] = alpha[i];
      t.putImageData(img, 0, 0);
      vctx.drawImage(tmp, 0, 0);
    } else {
      vctx.drawImage(src, 0, 0);
    }
    const r = Math.max(6, Math.round(Math.max(W, H) / 70));
    if (preview) {
      const { spriteScale: scale, crop } = preview;
      const s = preview.piece.shape;
      const cx = s.spriteCentroid.x / scale + crop.x0;
      const cy = s.spriteCentroid.y / scale + crop.y0;
      const gx = cx + s.grip.x / s.metersPerPixel / scale;
      const gy = cy - s.grip.y / s.metersPerPixel / scale;
      vctx.lineWidth = Math.max(2, r / 3);
      vctx.fillStyle = '#e53935';
      vctx.strokeStyle = '#fff';
      vctx.beginPath();
      vctx.arc(cx, cy, r, 0, Math.PI * 2);
      vctx.fill();
      vctx.stroke();
      vctx.strokeStyle = '#1e88e5';
      vctx.beginPath();
      vctx.moveTo(gx - r * 1.4, gy);
      vctx.lineTo(gx + r * 1.4, gy);
      vctx.moveTo(gx, gy - r * 1.4);
      vctx.lineTo(gx, gy + r * 1.4);
      vctx.stroke();
    }
    for (const p of points) {
      vctx.fillStyle = p.label ? '#43a047' : '#e53935';
      vctx.strokeStyle = '#fff';
      vctx.lineWidth = Math.max(2, r / 3);
      vctx.beginPath();
      vctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      vctx.fill();
      vctx.stroke();
    }
  }

  function setAlpha(a: Uint8ClampedArray | null): void {
    alpha = a;
    preview = null;
    if (a) {
      try {
        preview = makePieceDetailed(src, a, ctx.ownerId);
      } catch (e) {
        console.error(e);
        setMsg('形を作れませんでした。点で指定し直すか、切り抜かずに使ってください。', true);
      }
    }
    draw();
  }

  const okBtn = button('OK', 'primary big', () => {
    if (busy) return;
    if (preview) ctx.onDone(preview.piece);
  });
  const pointBtn = button('点で指定し直す', 'ghost', () => {
    if (busy) return;
    pointMode = true;
    goBtn.hidden = true;
    points = [];
    refresh();
    setMsg('切り抜きたい物をタップしてください。はみ出した所は「除く」にしてタップ。');
    draw();
  });
  const toggleBtn = button('含める', 'ghost toggle', () => {
    include = include ? 0 : 1;
    refresh();
  });
  const resetBtn = button('点をリセット', 'ghost', () => {
    points = [];
    draw();
  });
  const rawBtn = button('切り抜かずに使う', 'ghost', () => {
    if (busy) return;
    try {
      ctx.onDone(makePiece(src, null, ctx.ownerId));
    } catch (e) {
      console.error(e);
      setMsg('コマを作れませんでした。別の写真でお試しください。', true);
    }
  });
  const cancelBtn = button('キャンセル', 'link', () => ctx.onDone(null));
  const pointTools = el('div', { class: 'row tools' }, [toggleBtn, resetBtn]);

  function refresh(): void {
    okBtn.disabled = busy || !preview;
    pointBtn.disabled = busy;
    rawBtn.disabled = busy;
    toggleBtn.disabled = busy;
    resetBtn.disabled = busy;
    toggleBtn.textContent = include ? '含める（タップした所を残す）' : '除く（タップした所を消す）';
    toggleBtn.classList.toggle('exclude', !include);
    pointTools.hidden = !pointMode;
  }

  async function runAuto(): Promise<void> {
    busy = true;
    refresh();
    setModelProgress((r) => {
      bar.hidden = r >= 1;
      bar.value = r;
    });
    setMsg('自動で切り抜き中…（初回はモデルの読み込みで時間がかかります）');
    try {
      const a = await removeBackground(src);
      if (disposed) return;
      setAlpha(a);
      setMsg(preview ? '● 重心　＋ 持ち手。よければ OK を押してください。' : '');
    } catch (e) {
      console.error(e);
      if (disposed) return;
      setMsg(`自動の切り抜きに失敗しました。「点で指定し直す」か「切り抜かずに使う」をお試しください。（${errText(e)}）`, true);
    } finally {
      setModelProgress(null);
      bar.hidden = true;
      busy = false;
      refresh();
    }
  }

  async function runPoints(): Promise<void> {
    busy = true;
    refresh();
    setModelProgress((r) => {
      bar.hidden = r >= 1;
      bar.value = r;
    });
    setMsg('切り抜き中…（初回はモデルを読み込みます）');
    try {
      const a = await segmentWithPoints(src, points);
      if (disposed) return;
      setAlpha(a);
      setMsg(preview ? '' : '切り抜けませんでした。点を変えてみてください。', !preview);
    } catch (e) {
      console.error(e);
      if (disposed) return;
      setMsg(`点での切り抜きに失敗しました。「切り抜かずに使う」をお試しください。（${errText(e)}）`, true);
    } finally {
      setModelProgress(null);
      bar.hidden = true;
      busy = false;
      refresh();
    }
  }

  view.addEventListener('pointerdown', (e) => {
    if (!pointMode || busy || e.button !== 0) return;
    e.preventDefault();
    const p = cssToCanvas(e.clientX, e.clientY, view.getBoundingClientRect(), W, H);
    points.push({ x: p.x, y: p.y, label: include });
    draw();
    void runPoints();
  });

  const wrap = el('div', { class: 'overlay cutout' }, [
    el('div', { class: 'panel' }, [
      el('h3', { text: '切り抜き' }),
      el('div', { class: 'stage' }, [view]),
      bar,
      msg,
      pointTools,
      el('div', { class: 'row actions' }, [okBtn, pointBtn, rawBtn]),
      cancelBtn,
    ]),
  ]);
  root.append(wrap);
  const goBtn = button('続ける', 'primary big', () => {
    goBtn.hidden = true;
    void runAuto();
  });
  goBtn.hidden = true;
  wrap.querySelector('.actions')!.before(goBtn);
  refresh();
  draw();
  if (rmbgNeedsDownload()) {
    // Don't start a big download without telling the player (mobile data).
    setMsg('初回は切り抜きモデル（約 40〜90MB）を読み込みます。Wi-Fi をおすすめします。', false);
    goBtn.hidden = false;
    okBtn.disabled = true;
  } else {
    void runAuto();
  }
  return () => {
    disposed = true;
    setModelProgress(null);
    wrap.remove();
  };
}

/** Short error text shown to the player so phone failures can be reported without a console. */
function errText(e: unknown): string {
  const m = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return m.length > 120 ? `${m.slice(0, 120)}…` : m;
}
