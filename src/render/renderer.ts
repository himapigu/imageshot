import type { BodySnap, Material, PieceData, StageDef, Vec2 } from '../shared/types';
import { SNAPSHOT_HZ } from '../shared/constants';
import { SLING_ANCHOR } from '../physics/world';
import type { SessionView } from '../game/view';
import { WORLD_W, interpolate, makeTransform } from './transform';
import type { Transform } from './transform';

export { interpolate, makeTransform } from './transform';

const MATERIAL_COLOR: Record<Material, string> = { wood: '#b5835a', stone: '#8a8f98', ice: '#a8d8ea' };
const SNAP_INTERVAL_MS = 1000 / SNAPSHOT_HZ;

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private tf: Transform = makeTransform(1, 1);
  private dpr = 1;
  private images = new Map<string, HTMLImageElement>();
  private prev: BodySnap[] = [];
  private latest: BodySnap[] = [];
  private latestTick = -1;
  private latestAt = 0;
  private stageRef: StageDef | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
    this.resize();
  }

  resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width || this.canvas.clientWidth || 1);
    const h = Math.max(1, rect.height || this.canvas.clientHeight || 1);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.tf = makeTransform(w, h);
  }

  worldToScreen(p: Vec2): Vec2 {
    return this.tf.toScreen(p);
  }

  screenToWorld(p: Vec2): Vec2 {
    return this.tf.toWorld(p);
  }

  draw(view: SessionView, now: number, aim: Vec2 | null): void {
    const { ctx, tf } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const cssW = this.canvas.width / this.dpr;
    const cssH = this.canvas.height / this.dpr;
    ctx.fillStyle = '#cfe9ff';
    ctx.fillRect(0, 0, cssW, cssH);
    this.track(view, now);
    const stage = view.stage;
    if (!stage) return;

    const g = tf.toScreen({ x: 0, y: 0 });
    ctx.fillStyle = '#7a5c3a';
    ctx.fillRect(0, g.y - 1, cssW, 1);
    ctx.fillStyle = '#8bc34a';
    ctx.fillRect(tf.offsetX, g.y - 4, WORLD_W * tf.scale, 4);

    const bodies = this.currentBodies(view, now);
    const byId = new Map(bodies.map((b) => [b[0], b] as const));
    const removed = new Set(view.removed);

    this.drawSling(false, aim);
    for (const bl of stage.blocks) {
      if (removed.has(bl.id)) continue;
      const b = byId.get(bl.id);
      this.drawBlock(bl.w, bl.h, b ? b[1] : bl.x, b ? b[2] : bl.y, b ? b[3] : bl.angle, bl.material);
    }
    for (const t of stage.targets) {
      if (removed.has(t.id)) continue;
      const b = byId.get(t.id);
      this.drawTarget(t.r, b ? b[1] : t.x, b ? b[2] : t.y);
    }

    const allPieces = Object.values(view.pieces).flat();
    for (const [bodyId, pieceId] of Object.entries(view.shotPieces ?? {})) {
      const b = byId.get(bodyId);
      if (!b || removed.has(bodyId)) continue;
      const piece = allPieces.find((p) => p.id === pieceId);
      if (!piece) continue;
      let x = b[1];
      let y = b[2];
      if (aim && view.phase === 'aiming' && view.activePiece?.bodyId === bodyId) {
        x = SLING_ANCHOR.x + aim.x - piece.shape.grip.x;
        y = SLING_ANCHOR.y + aim.y - piece.shape.grip.y;
      }
      this.drawPiece(piece, x, y, b[3]);
    }
    this.drawSling(true, aim);
  }

  // ---- interpolation ----

  /** Remember the previous and latest snapshots (by snapTick) and when the latest arrived. */
  private track(view: SessionView, now: number): void {
    if (view.stage !== this.stageRef) {
      this.stageRef = view.stage;
      this.prev = view.bodies;
      this.latest = view.bodies;
      this.latestTick = view.snapTick;
      this.latestAt = now;
      return;
    }
    if (view.snapTick !== this.latestTick) {
      this.prev = this.latest;
      this.latestAt = now;
      this.latestTick = view.snapTick;
    }
    this.latest = view.bodies;
  }

  private currentBodies(view: SessionView, now: number): BodySnap[] {
    if (view.phase !== 'flying') return this.latest;
    return interpolate(this.prev, this.latest, (now - this.latestAt) / SNAP_INTERVAL_MS);
  }

  // ---- drawing ----

  private drawBlock(w: number, h: number, x: number, y: number, angle: number, m: Material): void {
    const { ctx, tf } = this;
    const c = tf.toScreen({ x, y });
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(-angle);
    ctx.fillStyle = MATERIAL_COLOR[m];
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 1;
    ctx.fillRect((-w / 2) * tf.scale, (-h / 2) * tf.scale, w * tf.scale, h * tf.scale);
    ctx.strokeRect((-w / 2) * tf.scale, (-h / 2) * tf.scale, w * tf.scale, h * tf.scale);
    ctx.restore();
  }

  private drawTarget(r: number, x: number, y: number): void {
    const { ctx, tf } = this;
    const c = tf.toScreen({ x, y });
    const R = r * tf.scale;
    ctx.fillStyle = '#4caf50';
    ctx.strokeStyle = '#1b5e20';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(c.x, c.y, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1b5e20';
    ctx.beginPath();
    ctx.arc(c.x - R * 0.35, c.y - R * 0.2, R * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c.x + R * 0.35, c.y - R * 0.2, R * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c.x, c.y + R * 0.1, R * 0.45, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  }

  private image(piece: PieceData): HTMLImageElement {
    let img = this.images.get(piece.id);
    if (!img) {
      img = new Image();
      img.src = piece.sprite;
      this.images.set(piece.id, img);
    }
    return img;
  }

  private drawPiece(piece: PieceData, x: number, y: number, angle: number): void {
    const { ctx, tf } = this;
    const c = tf.toScreen({ x, y });
    const img = this.image(piece);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(-angle);
    if (img.complete && img.naturalWidth > 0) {
      const s = piece.shape.metersPerPixel * tf.scale;
      const sc = piece.shape.spriteCentroid;
      ctx.drawImage(img, -sc.x * s, -sc.y * s, img.naturalWidth * s, img.naturalHeight * s);
    } else {
      ctx.fillStyle = '#ffb74d';
      ctx.strokeStyle = '#6d4c41';
      ctx.lineWidth = 1;
      for (const poly of piece.shape.polygons) {
        ctx.beginPath();
        poly.forEach((v, i) => {
          const px = v.x * tf.scale;
          const py = -v.y * tf.scale;
          if (i) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Back pass: posts and the rear band; front pass: the front band over the piece. */
  private drawSling(front: boolean, aim: Vec2 | null): void {
    const { ctx, tf } = this;
    const a = tf.toScreen(SLING_ANCHOR);
    const postH = 1.6 * tf.scale;
    const dx = 0.35 * tf.scale;
    ctx.lineCap = 'round';
    if (!front) {
      ctx.strokeStyle = '#5d4037';
      ctx.lineWidth = Math.max(3, 0.25 * tf.scale);
      ctx.beginPath();
      ctx.moveTo(a.x, tf.groundY);
      ctx.lineTo(a.x, a.y + postH * 0.2);
      ctx.moveTo(a.x, a.y + postH * 0.2);
      ctx.lineTo(a.x - dx, a.y - postH * 0.3);
      ctx.moveTo(a.x, a.y + postH * 0.2);
      ctx.lineTo(a.x + dx, a.y - postH * 0.3);
      ctx.stroke();
      if (aim) this.band(a, aim, -dx);
    } else if (aim) {
      this.band(a, aim, dx);
    }
  }

  private band(a: Vec2, aim: Vec2, dx: number): void {
    const { ctx, tf } = this;
    const tip = tf.toScreen({ x: SLING_ANCHOR.x + aim.x, y: SLING_ANCHOR.y + aim.y });
    ctx.strokeStyle = '#3e2723';
    ctx.lineWidth = Math.max(2, 0.12 * tf.scale);
    ctx.beginPath();
    ctx.moveTo(a.x + dx, a.y - 0.5 * tf.scale);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
  }
}
