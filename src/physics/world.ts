import * as planck from 'planck';
import type { BodySnap, Material, PieceShape, ScoreEvent, StageDef, Vec2 } from '../shared/types';
import { PHYS_DT, PIECE_DENSITY, SETTLE_SPEED, SETTLE_TIME, SHOT_TIMEOUT } from '../shared/constants';
import { DRAG_K, dragForce } from './drag';

export { DRAG_K } from './drag';
export const WORLD_WIDTH = 60;
export const SLING_ANCHOR: Vec2 = { x: 6, y: 4 };

const MATERIALS: Record<Material, { density: number; hp: number }> = {
  wood: { density: 0.6, hp: 15 },
  stone: { density: 2.0, hp: 40 },
  ice: { density: 0.9, hp: 8 },
};
/** Tuned with dev/balance.sim.ts: a direct hit breaks a target roughly 55-90% of the time. */
const TARGET_HP = 8;
const TARGET_DENSITY = 0.5;
/** Per-contact, per-step normal impulse below this is treated as resting load, not damage. */
const DAMAGE_FLOOR = 2;
const OUT_MIN_X = -5, OUT_MAX_X = 42, OUT_MIN_Y = -5;

interface Info { id: string; kind: 'piece' | 'block' | 'target' }

export class GameWorld {
  private world = new planck.World({ gravity: planck.Vec2(0, -9.8) });
  private bodies = new Map<string, planck.Body>();
  private hp = new Map<string, number>();
  private damage = new Map<string, number>();
  private hulls = new Map<string, Vec2[]>();
  private grips = new Map<string, Vec2>();
  private launched = new Set<string>();
  private destroyed: string[] = [];
  private dragK: number;
  private shotSteps = 0;
  private calmSteps = 0;
  private hasLaunched = false;

  constructor(stage: StageDef, opts: { dragK?: number } = {}) {
    this.dragK = opts.dragK ?? DRAG_K;
    const ground = this.world.createBody({ type: 'static', position: planck.Vec2(WORLD_WIDTH / 2, 0) });
    ground.createFixture({ shape: planck.Box(WORLD_WIDTH / 2 + 10, 5, planck.Vec2(0, -5), 0), friction: 0.8 });

    for (const b of stage.blocks) {
      const m = MATERIALS[b.material];
      const body = this.world.createBody({ type: 'dynamic', position: planck.Vec2(b.x, b.y), angle: b.angle, userData: { id: b.id, kind: 'block' } as Info });
      body.createFixture({ shape: planck.Box(b.w / 2, b.h / 2), density: m.density, friction: 0.6, restitution: 0.05 });
      this.bodies.set(b.id, body);
      this.hp.set(b.id, m.hp);
    }
    for (const t of stage.targets) {
      const body = this.world.createBody({ type: 'dynamic', position: planck.Vec2(t.x, t.y), userData: { id: t.id, kind: 'target' } as Info });
      body.createFixture({ shape: planck.Circle(t.r), density: TARGET_DENSITY, friction: 0.6, restitution: 0.1 });
      this.bodies.set(t.id, body);
      this.hp.set(t.id, TARGET_HP);
    }

    this.world.on('post-solve', (contact, impulse) => {
      const total = impulse.normalImpulses.reduce((s, v) => s + v, 0);
      if (total < DAMAGE_FLOOR) return;
      for (const f of [contact.getFixtureA(), contact.getFixtureB()]) {
        const info = f.getBody().getUserData() as Info | null;
        if (info && info.kind !== 'piece') this.damage.set(info.id, (this.damage.get(info.id) ?? 0) + total);
      }
    });
  }

  spawnPiece(id: string, shape: PieceShape): void {
    const pos = planck.Vec2(SLING_ANCHOR.x - shape.grip.x, SLING_ANCHOR.y - shape.grip.y);
    const body = this.world.createBody({ type: 'dynamic', position: pos, gravityScale: 0, userData: { id, kind: 'piece' } as Info });
    for (const poly of shape.polygons) {
      body.createFixture({
        shape: planck.Polygon(poly.map(p => planck.Vec2(p.x, p.y))),
        density: PIECE_DENSITY, friction: 0.6, restitution: 0.1,
      });
    }
    this.bodies.set(id, body);
    this.hulls.set(id, shape.hull.map(p => ({ x: p.x, y: p.y })));
    this.grips.set(id, { x: shape.grip.x, y: shape.grip.y });
  }

  /** Remove a spawned piece that has not been launched (re-select before shooting). */
  removePiece(id: string): void {
    const body = this.bodies.get(id);
    if (!body || this.launched.has(id) || (body.getUserData() as Info).kind !== 'piece') return;
    this.world.destroyBody(body);
    this.bodies.delete(id);
    this.hulls.delete(id);
    this.grips.delete(id);
  }

  pieceMass(id: string): number {
    return this.bodies.get(id)?.getMass() ?? 0;
  }

  angularVelocity(id: string): number {
    return this.bodies.get(id)?.getAngularVelocity() ?? 0;
  }

  launch(id: string, impulse: Vec2): void {
    const body = this.bodies.get(id);
    const grip = this.grips.get(id);
    if (!body || !grip || this.launched.has(id)) return;
    const point = body.getWorldPoint(planck.Vec2(grip.x, grip.y));
    body.setGravityScale(1);
    body.applyLinearImpulse(planck.Vec2(impulse.x, impulse.y), point, true);
    this.launched.add(id);
    this.hasLaunched = true;
    this.shotSteps = 0;
    this.calmSteps = 0;
  }

  step(): ScoreEvent[] {
    for (const id of this.launched) {
      const body = this.bodies.get(id);
      const hull = this.hulls.get(id);
      if (!body || !hull) continue;
      const v = body.getLinearVelocity();
      if (Math.hypot(v.x, v.y) < 1e-3) continue;
      const hw = hull.map(p => {
        const w = body.getWorldPoint(planck.Vec2(p.x, p.y));
        return { x: w.x, y: w.y };
      });
      const c = body.getWorldCenter();
      const d = dragForce(hw, { x: c.x, y: c.y }, { x: v.x, y: v.y }, this.dragK);
      body.applyForce(planck.Vec2(d.force.x, d.force.y), planck.Vec2(d.point.x, d.point.y), true);
    }
    this.damage.clear();
    this.world.step(PHYS_DT);

    const events: ScoreEvent[] = [];
    const strays: string[] = [];
    for (const [id, body] of this.bodies) {
      const info = body.getUserData() as Info;
      const p = body.getPosition();
      const out = p.x < OUT_MIN_X || p.x > OUT_MAX_X || p.y < OUT_MIN_Y;
      if (info.kind === 'piece') {
        // A piece that left the world can never settle: remove it (no score) so it cannot stall the shot.
        if (out && this.launched.has(id)) strays.push(id);
        continue;
      }
      const dmg = this.damage.get(id) ?? 0;
      const left = (this.hp.get(id) ?? 0) - dmg;
      this.hp.set(id, left);
      if (out || left <= 0) events.push({ kind: info.kind, id });
    }
    for (const e of events) this.destroy(e.id);
    for (const id of strays) this.destroy(id);

    if (this.hasLaunched) {
      this.shotSteps++;
      this.calmSteps = this.allCalm() ? this.calmSteps + 1 : 0;
    }
    return events;
  }

  private destroy(id: string): void {
    const body = this.bodies.get(id);
    if (!body) return;
    this.world.destroyBody(body);
    this.bodies.delete(id);
    this.hp.delete(id);
    this.hulls.delete(id);
    this.grips.delete(id);
    this.launched.delete(id);
    this.destroyed.push(id);
  }

  private allCalm(): boolean {
    for (const body of this.bodies.values()) {
      const v = body.getLinearVelocity();
      if (Math.hypot(v.x, v.y) >= SETTLE_SPEED || Math.abs(body.getAngularVelocity()) >= SETTLE_SPEED) return false;
    }
    return true;
  }

  isSettled(): boolean {
    if (!this.hasLaunched) return true;
    return this.calmSteps * PHYS_DT >= SETTLE_TIME || this.shotSteps * PHYS_DT >= SHOT_TIMEOUT;
  }

  snapshot(): BodySnap[] {
    const out: BodySnap[] = [];
    for (const [id, body] of this.bodies) {
      const p = body.getPosition();
      const a = body.getAngle();
      out.push([id, p.x, p.y, Math.atan2(Math.sin(a), Math.cos(a))]); // normalized to (-PI, PI]
    }
    return out;
  }

  /** Guest side: place known bodies at the snapshot pose; non-piece bodies missing from it are gone. */
  applySnapshot(s: BodySnap[]): void {
    const present = new Set<string>();
    for (const [id, x, y, a] of s) {
      present.add(id);
      const body = this.bodies.get(id);
      if (!body) continue;
      body.setTransform(planck.Vec2(x, y), a);
      body.setLinearVelocity(planck.Vec2(0, 0));
      body.setAngularVelocity(0);
    }
    for (const [id, body] of [...this.bodies]) {
      if ((body.getUserData() as Info).kind !== 'piece' && !present.has(id)) this.destroy(id);
    }
  }

  removed(): string[] {
    return [...this.destroyed];
  }

  targetsRemaining(): number {
    let n = 0;
    for (const body of this.bodies.values()) if ((body.getUserData() as Info).kind === 'target') n++;
    return n;
  }
}
