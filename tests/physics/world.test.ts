import { GameWorld, SLING_ANCHOR } from '../../src/physics/world';
import { stages } from '../../src/physics/stages';
import type { PieceShape, Polygon } from '../../src/shared/types';

function shapeOf(polys: Polygon[]): PieceShape {
  // polys already centroid-centred for the shapes used here (or close enough: we compute grip from bbox)
  const pts = polys.flat();
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  return {
    polygons: polys, hull: hullOf(pts),
    grip: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    halfExtents: { x: (maxX - minX) / 2, y: (maxY - minY) / 2 },
    metersPerPixel: 0.01, spriteCentroid: { x: 0, y: 0 },
  };
}
function hullOf(pts: { x: number; y: number }[]): Polygon {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: any, a: any, b: any) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: any[] = [], up: any[] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  lo.pop(); up.pop();
  return lo.concat(up);
}
const rect = (hw: number, hh: number): Polygon => [
  { x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh },
];
const square = () => shapeOf([rect(0.5, 0.5)]);
const rod = () => shapeOf([rect(0.25, 1)]); // 0.5 x 2, vertical: broadside to horizontal flight
// L piece of 3 cells, total area 1 (PIECE_AREA), centroid-centred
function lShape(): PieceShape {
  const c = Math.sqrt(1 / 3); // cell side
  const cells = [[0, 0], [1, 0], [0, 1]];
  const cx = cells.reduce((s, q) => s + (q[0] + 0.5) * c, 0) / 3;
  const cy = cells.reduce((s, q) => s + (q[1] + 0.5) * c, 0) / 3;
  const polys = cells.map(([i, j]) => rect(c / 2, c / 2).map(p => ({ x: p.x + (i + 0.5) * c - cx, y: p.y + (j + 0.5) * c - cy })));
  return shapeOf(polys);
}

function fire(w: GameWorld, id: string, shape: PieceShape, v: { x: number; y: number }) {
  w.spawnPiece(id, shape);
  w.launch(id, { x: v.x * w.pieceMass(id), y: v.y * w.pieceMass(id) });
}

const DRAG_TEST_K = 0.02;

function landingX(shape: PieceShape): number {
  const w = new GameWorld({ name: 'empty', blocks: [], targets: [] }, { dragK: DRAG_TEST_K });
  fire(w, 'p', shape, { x: 14, y: 14 });
  for (let i = 0; i < 1200; i++) {
    w.step();
    const s = w.snapshot().find(b => b[0] === 'p')!;
    const lowest = Math.min(...shape.hull.map(h => s[2] + Math.sin(s[3]) * h.x + Math.cos(s[3]) * h.y));
    if (i > 5 && lowest <= 0.02) return s[1];
  }
  throw new Error('never landed');
}

describe('GameWorld', () => {
  it('square piece does not spin; L piece does', () => {
    const w1 = new GameWorld(stages[0], { dragK: DRAG_TEST_K });
    fire(w1, 'sq', square(), { x: 15, y: 15 });
    for (let i = 0; i < 30; i++) w1.step();
    expect(Math.abs(w1.angularVelocity('sq'))).toBeLessThan(0.01);
    const w2 = new GameWorld(stages[0], { dragK: DRAG_TEST_K });
    fire(w2, 'L', lShape(), { x: 20, y: 10 });
    for (let i = 0; i < 30; i++) w2.step();
    expect(Math.abs(w2.angularVelocity('L'))).toBeGreaterThan(0.5);
  });

  it('broadside rod lands at least 10% shorter than a square (explicit dragK 0.02)', () => {
    const xs = landingX(square());
    const xr = landingX(rod());
    expect(xr).toBeLessThan(xs * 0.9);
  });

  it('waits at the sling until launched', () => {
    const w = new GameWorld(stages[0]);
    w.spawnPiece('p', square());
    for (let i = 0; i < 30; i++) w.step();
    const s = w.snapshot().find(b => b[0] === 'p')!;
    expect(s[1]).toBeCloseTo(SLING_ANCHOR.x);
    expect(s[2]).toBeCloseTo(SLING_ANCHOR.y);
    expect(w.isSettled()).toBe(true);
  });

  it('snapshot round-trips through applySnapshot', () => {
    const a = new GameWorld(stages[0]);
    const b = new GameWorld(stages[0]);
    a.spawnPiece('p', square()); b.spawnPiece('p', square());
    a.launch('p', { x: 20, y: 20 });
    for (let i = 0; i < 40; i++) a.step();
    b.applySnapshot(a.snapshot());
    const sa = a.snapshot(), sb = b.snapshot();
    expect(sb.map(r => r[0])).toEqual(sa.map(r => r[0]));
    sa.forEach((r, i) => { for (let j = 1; j < 4; j++) expect(sb[i][j] as number).toBeCloseTo(r[j] as number, 9); });
  });

  it('stage towers do not collapse on their own', () => {
    for (const st of stages) {
      const w = new GameWorld(st);
      let events = 0;
      for (let i = 0; i < 120; i++) events += w.step().length;
      expect(events).toBe(0);
      expect(w.targetsRemaining()).toBe(st.targets.length);
    }
  });

  it('a piece smashing a target scores it and removes it', () => {
    const stage = { name: 't', blocks: [], targets: [{ id: 'tt', x: 12, y: 0.5, r: 0.5 }] };
    const w = new GameWorld(stage);
    w.spawnPiece('p', square());
    w.launch('p', { x: 20 * w.pieceMass('p'), y: -10 * w.pieceMass('p') }); // fast, downward into the target
    const ev: { kind: string; id: string }[] = [];
    for (let i = 0; i < 600 && !(i > 5 && w.isSettled()); i++) ev.push(...w.step());
    expect(ev).toContainEqual({ kind: 'target', id: 'tt' });
    expect(w.targetsRemaining()).toBe(0);
    expect(w.removed()).toContain('tt');
  });

  it('a piece smashing a weak block scores a block event', () => {
    const stage = { name: 'b', blocks: [{ id: 'ib', x: 12, y: 0.5, w: 1, h: 1, angle: 0, material: 'ice' as const }], targets: [] };
    const w = new GameWorld(stage);
    w.spawnPiece('p', square());
    w.launch('p', { x: 20 * w.pieceMass('p'), y: -10 * w.pieceMass('p') });
    const ev: { kind: string; id: string }[] = [];
    for (let i = 0; i < 300; i++) ev.push(...w.step());
    expect(ev).toContainEqual({ kind: 'block', id: 'ib' });
    expect(w.removed()).toContain('ib');
  });

  it('a target out of bounds is destroyed', () => {
    const w = new GameWorld({ name: 'o', blocks: [], targets: [{ id: 'far', x: 70, y: 3, r: 0.5 }] });
    const ev = w.step();
    expect(ev).toEqual([{ kind: 'target', id: 'far' }]);
    expect(w.targetsRemaining()).toBe(0);
  });

  it('applySnapshot removes non-piece bodies absent from the snapshot', () => {
    const w = new GameWorld(stages[0]);
    w.spawnPiece('p', square());
    const snap = w.snapshot().filter(b => b[0] !== 't1');
    w.applySnapshot(snap);
    expect(w.removed()).toContain('t1');
    expect(w.snapshot().some(b => b[0] === 't1')).toBe(false);
    expect(w.snapshot().some(b => b[0] === 'p')).toBe(true);
  });

  it('snapshot round-trips a spinning L piece including angle', () => {
    const a = new GameWorld(stages[0]);
    const b = new GameWorld(stages[0]);
    for (const w of [a, b]) w.spawnPiece('L', lShape());
    a.launch('L', { x: 12, y: 6 }); // stays inside the world for the 2 s below
    for (let i = 0; i < 120; i++) a.step();
    const sa = a.snapshot();
    b.applySnapshot(sa);
    const sb = b.snapshot();
    expect(sb.map(r => r[0])).toEqual(sa.map(r => r[0]));
    sa.forEach((r, i) => { for (let j = 1; j < 4; j++) expect(sb[i][j] as number).toBeCloseTo(r[j] as number, 9); });
    for (const r of sa) { expect(r[3]).toBeLessThanOrEqual(Math.PI); expect(r[3]).toBeGreaterThan(-Math.PI); }
  });

  it('settles after a shot (or times out)', () => {
    const w = new GameWorld(stages[0]);
    w.spawnPiece('p', square());
    w.launch('p', { x: 15, y: 15 });
    expect(w.isSettled()).toBe(false);
    for (let i = 0; i < 60 * 11; i++) w.step();
    expect(w.isSettled()).toBe(true);
  });

  it('a piece flung off the edge of the world is removed without score and the shot settles early', () => {
    const w = new GameWorld(stages[0]);
    w.spawnPiece('p', square());
    const m = w.pieceMass('p');
    w.launch('p', { x: -30 * m, y: 2 * m }); // backwards, away from the stage
    const events: unknown[] = [];
    let steps = 0;
    while (steps < 60 * 10 && !(steps > 5 && w.isSettled())) {
      events.push(...w.step());
      steps++;
    }
    expect(events).toEqual([]);
    expect(w.removed()).toContain('p');
    expect(w.snapshot().some((b) => b[0] === 'p')).toBe(false);
    expect(steps).toBeLessThan(60 * 5); // well before SHOT_TIMEOUT (10 s)
  });
});
