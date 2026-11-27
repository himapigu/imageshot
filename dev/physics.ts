import { GameWorld } from '../src/physics/world';
import { DRAG_K } from '../src/physics/drag';
import type { PieceShape, Polygon } from '../src/shared/types';

const rect = (hw: number, hh: number): Polygon => [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }];
const mk = (polys: Polygon[], grip = { x: 0, y: 0 }): PieceShape => ({
  polygons: polys, hull: polys.length === 1 ? polys[0] : rect(0.6, 0.6), grip, halfExtents: { x: 0.5, y: 0.5 },
  metersPerPixel: 0.01, spriteCentroid: { x: 0, y: 0 },
});
const c = Math.sqrt(1 / 3);
const L = mk([[0, 0], [1, 0], [0, 1]].map(([i, j]) => rect(c / 2, c / 2).map(p => ({ x: p.x + (i - 0.5) * c, y: p.y + (j - 0.5) * c }))), { x: 0.1, y: 0.1 });
const shapes: [string, PieceShape][] = [['square', mk([rect(0.5, 0.5)])], ['L', L], ['rod', mk([rect(0.18, 1.41)])]];

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const kIn = document.getElementById('k') as HTMLInputElement;
kIn.value = String(DRAG_K);
const S = 20;

document.getElementById('go')!.onclick = () => {
  const w = new GameWorld({ name: 'empty', blocks: [], targets: [] }, { dragK: Number(kIn.value) });
  shapes.forEach(([id, s]) => { w.spawnPiece(id, s); w.launch(id, { x: 20 * w.pieceMass(id), y: 17 * w.pieceMass(id) }); });
  const trails = new Map<string, [number, number][]>();
  const out = document.getElementById('out')!;
  const tick = () => {
    w.step();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const [id, x, y] of w.snapshot()) {
      const t = trails.get(id) ?? []; t.push([x, y]); trails.set(id, t);
      ctx.beginPath(); t.forEach(([px, py], i) => (i ? ctx.lineTo(px * S, 380 - py * S) : ctx.moveTo(px * S, 380 - py * S))); ctx.stroke();
    }
    out.textContent = [...trails].map(([id, t]) => `${id}:${t[t.length - 1][0].toFixed(1)}`).join('  ');
    if (!w.isSettled()) requestAnimationFrame(tick);
  };
  tick();
};
