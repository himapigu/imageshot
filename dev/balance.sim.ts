// Headless test play: sweeps launch angle x pull strength for several piece shapes on every stage
// using the real GameWorld, and prints reach and destruction statistics.
import { GameWorld, SLING_ANCHOR } from '../src/physics/world';
import { pullToImpulse } from '../src/physics/launch';
import { stages } from '../src/physics/stages';
import { buildPieceShape } from '../src/piece/shape';
import { SLING_MAX, PHYS_DT } from '../src/shared/constants';
import type { Mask, PieceShape, StageDef } from '../src/shared/types';

function mask(w: number, h: number, inside: (x: number, y: number) => boolean): Mask {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = inside(x, y) ? 1 : 0;
  return { width: w, height: h, data };
}
const SHAPES: Record<string, PieceShape> = {
  square: buildPieceShape(mask(100, 100, (x, y) => x > 5 && x < 95 && y > 5 && y < 95), 1),
  ball: buildPieceShape(mask(100, 100, (x, y) => (x - 50) ** 2 + (y - 50) ** 2 < 45 ** 2), 1),
  stick: buildPieceShape(mask(200, 50, (x, y) => x > 5 && x < 195 && y > 10 && y < 40), 1),
  ell: buildPieceShape(mask(100, 100, (x, y) => (x > 5 && x < 35 && y > 5 && y < 95) || (x > 5 && x < 95 && y > 65 && y < 95)), 1),
};

const ANGLES = Array.from({ length: 15 }, (_, i) => 10 + i * 5); // 10..80 deg
const PULLS = Array.from({ length: 11 }, (_, i) => 0.5 + i * 0.25).filter(p => p <= SLING_MAX + 1e-9);

function shoot(stage: StageDef, shape: PieceShape, deg: number, len: number) {
  const w = new GameWorld(stage);
  w.spawnPiece('p', shape);
  const a = (deg * Math.PI) / 180;
  const imp = pullToImpulse({ x: -Math.cos(a) * len, y: -Math.sin(a) * len }, w.pieceMass('p'))!;
  w.launch('p', imp);
  let targets = 0, blocks = 0, landX = NaN, steps = 0, peak = 0, near = false;
  while (!w.isSettled() && steps < 2000) {
    for (const e of w.step()) e.kind === 'target' ? targets++ : blocks++;
    steps++;
    const s = w.snapshot().find(b => b[0] === 'p');
    if (s) {
      peak = Math.max(peak, s[2]);
      if (!near && steps < 240) for (const t of stage.targets) if (Math.hypot(s[1] - t.x, s[2] - t.y) < t.r + 0.6) near = true;
      if (Number.isNaN(landX) && steps > 5 && s[2] < 1.2) landX = s[1];
    }
  }
  return { targets, blocks, landX, peak, near, secs: steps * PHYS_DT };
}

test('balance report', () => {
  const empty: StageDef = { name: 'empty', blocks: [], targets: [] };
  console.log(`sling at x=${SLING_ANCHOR.x}; shapes: ${Object.keys(SHAPES).join(" ")}`);
  for (const [name, shape] of Object.entries(SHAPES)) {
    let best = 0, bestDeg = 0;
    for (const d of ANGLES) {
      const r = shoot(empty, shape, d, SLING_MAX);
      if (r.landX > best) { best = r.landX; bestDeg = d; }
    }
    const r45 = shoot(empty, shape, 45, SLING_MAX);
    console.log(`reach ${name.padEnd(6)} max x=${best.toFixed(1)} @${bestDeg}deg  (45deg: x=${r45.landX.toFixed(1)} peak ${r45.peak.toFixed(1)}m)`);
  }
  stages.forEach((st, i) => {
    const idle = new GameWorld(st);
    for (let k = 0; k < 600; k++) idle.step();
    console.log(`stage${i + 1} idle 10s: removed [${idle.removed().join(',')}]`);
    const tx = st.targets.map(t => t.x).join(',');
    for (const [name, shape] of Object.entries(SHAPES)) {
      let hit = 0, n = 0, maxT = 0, sumT = 0, blk = 0, nearN = 0, nearK = 0;
      for (const d of ANGLES) for (const p of PULLS) {
        const r = shoot(st, shape, d, p);
        n++; sumT += r.targets; blk += r.blocks;
        if (r.targets > 0) hit++;
        if (r.near) { nearN++; if (r.targets > 0) nearK++; }
        maxT = Math.max(maxT, r.targets);
      }
      console.log(`stage${i + 1} [targets x=${tx}] ${name.padEnd(6)} shots-killing-target ${(100 * hit / n).toFixed(0).padStart(3)}%  best ${maxT}/${st.targets.length}  avg targets ${(sumT / n).toFixed(2)}  blocks/shot ${(blk / n).toFixed(2)}  direct-hit kill ${nearN ? (100 * nearK / nearN).toFixed(0) : '-'}% of ${nearN}`);
    }
  });
});
