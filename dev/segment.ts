import { loadImage } from '../src/piece/imageIO';
import { preloadRmbg, removeBackground, segmentWithPoints } from '../src/piece/segment';
import { makePiece } from '../src/piece/makePiece';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const view = $<HTMLCanvasElement>('view');
const logEl = $('log');
const log = (s: string) => { logEl.textContent += s + '\n'; console.info(s); };

let img: HTMLCanvasElement | null = null;
let alpha: Uint8ClampedArray | null = null;
let points: { x: number; y: number; label: 0 | 1 }[] = [];
let busy = false;

function draw(): void {
  if (!img) return;
  view.width = img.width;
  view.height = img.height;
  const ctx = view.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  if (alpha) {
    const ov = ctx.getImageData(0, 0, img.width, img.height);
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] > 127) { ov.data[i * 4] = ov.data[i * 4] * 0.5 + 127; ov.data[i * 4 + 2] *= 0.5; }
    }
    ctx.putImageData(ov, 0, 0);
  }
  for (const p of points) {
    ctx.fillStyle = p.label ? '#0c0' : '#e00';
    ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, Math.PI * 2); ctx.fill();
  }
  if (alpha) overlayPiece(ctx);
}

function overlayPiece(ctx: CanvasRenderingContext2D): void {
  if (!img || !alpha) return;
  const piece = makePiece(img, alpha, 'dev');
  const s = piece.shape;
  // sprite px -> canvas px
  const spriteToCanvas = Math.max(img.width, img.height) / 256;
  const mpp = s.metersPerPixel;
  const cx = s.spriteCentroid.x * spriteToCanvas, cy = s.spriteCentroid.y * spriteToCanvas;
  const toCanvas = (v: { x: number; y: number }) => ({
    x: cx + (v.x / mpp) * spriteToCanvas,
    y: cy - (v.y / mpp) * spriteToCanvas,
  });
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0f0';
  for (const poly of s.polygons) {
    ctx.beginPath();
    poly.forEach((v, i) => { const c = toCanvas(v); i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y); });
    ctx.closePath(); ctx.stroke();
  }
  ctx.fillStyle = '#f00';
  ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fill();
  const g = toCanvas(s.grip);
  ctx.strokeStyle = '#00f';
  ctx.beginPath(); ctx.moveTo(g.x - 10, g.y); ctx.lineTo(g.x + 10, g.y); ctx.moveTo(g.x, g.y - 10); ctx.lineTo(g.x, g.y + 10); ctx.stroke();
  log(`polygons=${s.polygons.length} verts=${s.polygons.map(p => p.length).join(',')} m/px=${mpp.toExponential(3)} sprite=${piece.sprite.slice(0, 20)} (${piece.sprite.length} chars)`);
}

async function onFile(f: File | undefined): Promise<void> {
  if (!f) return;
  img = await loadImage(f); // new canvas object invalidates the SAM embedding cache
  alpha = null; points = [];
  log(`image ${img.width}x${img.height}`);
  draw();
}

async function guard(fn: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  try { await fn(); } catch (e) { log('ERROR ' + String(e)); console.error(e); } finally { busy = false; }
}

$<HTMLInputElement>('file').addEventListener('change', e => void onFile((e.target as HTMLInputElement).files?.[0]));
$<HTMLInputElement>('cam').addEventListener('change', e => void onFile((e.target as HTMLInputElement).files?.[0]));
$('clear').addEventListener('click', () => { points = []; alpha = null; draw(); });
$('rect').addEventListener('click', () => { alpha = null; points = []; draw(); log('rect piece (alpha=null)'); });
$('rmbg').addEventListener('click', () => void guard(async () => {
  if (!img) return;
  const t0 = performance.now();
  await preloadRmbg(r => { logEl.dataset.p = r.toFixed(2); });
  alpha = await removeBackground(img);
  points = [];
  log(`RMBG done ${(performance.now() - t0).toFixed(0)}ms`);
  draw();
}));
view.addEventListener('click', ev => void guard(async () => {
  if (!img) return;
  const r = view.getBoundingClientRect();
  const label = ((document.querySelector('input[name=mode]:checked') as HTMLInputElement).value === '1' ? 1 : 0) as 0 | 1;
  points.push({ x: ((ev.clientX - r.left) / r.width) * img.width, y: ((ev.clientY - r.top) / r.height) * img.height, label });
  const t0 = performance.now();
  alpha = await segmentWithPoints(img, points);
  log(`SlimSAM done ${(performance.now() - t0).toFixed(0)}ms points=${points.length}`);
  draw();
}));
