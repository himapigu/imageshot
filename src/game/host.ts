import type { Transport } from '../net/transport';
import type { Msg } from '../net/protocol';
import type { BodySnap, PieceData, ScoreEvent, Vec2 } from '../shared/types';
import { DEFAULT_SHOTS, MAX_PIECES, MAX_PLAYERS } from '../shared/constants';
import { GameWorld } from '../physics/world';
import { stages } from '../physics/stages';
import { pullToImpulse } from '../physics/launch';
import { applyEvents, createGame, currentPlayer, endTurn, playerLeft } from './rules';
import type { GameState, PlayerInfo } from './rules';
import { MAX_SHOTS, MIN_SHOTS, initialBodies, isFinitePull, isValidPiece } from './view';
import type { SessionView } from './view';

export type { SessionView } from './view';

const SNAP_EVERY = 3; // 60Hz physics -> 20Hz snapshots

interface Flight {
  shooter: string;
  events: ScoreEvent[];
  ticks: number;
}

/**
 * Host-authoritative session. Own peer id is read lazily from the transport; with the Trystero
 * transport it is '' until `t.ready` resolves, so create it via `await HostSession.create(...)`.
 */
export class HostSession {
  private guests = new Map<string, string>(); // peerId -> name, join order
  private readySet = new Set<string>();
  private pieces: Record<string, PieceData[]> = {};
  private shots = DEFAULT_SHOTS;
  private phase: SessionView['phase'] = 'lobby';
  private state: GameState | null = null;
  private gameWorld: GameWorld | null = null;
  private bodies: BodySnap[] = [];
  private removed: string[] = [];
  private snapTick = 0;
  private activePiece: { bodyId: string; pieceId: string } | null = null;
  private shotSeq = 0;
  private shotPieces: Record<string, string> = {};
  private flight: Flight | null = null;
  private listeners: ((v: SessionView) => void)[] = [];

  constructor(private t: Transport, private hostName: string) {
    t.onMessage((m, from) => this.onMsg(m, from));
    t.onPeerLeave((id) => this.onLeave(id));
  }

  /** Waits for the transport to know its own id before handing out the session. */
  static async create(t: Transport, hostName: string): Promise<HostSession> {
    const s = new HostSession(t, hostName);
    if (t.ready) await t.ready;
    return s;
  }

  /** The authoritative world (host only; exposed for tests and debug overlays). */
  get world(): GameWorld | null {
    return this.gameWorld;
  }

  on(ev: 'update', cb: (view: SessionView) => void): void {
    if (ev === 'update') this.listeners.push(cb);
  }

  leave(): void {
    this.t.leave();
  }

  view(): SessionView {
    const me = this.t.selfId;
    return {
      phase: this.phase,
      players: this.state ? this.state.players : this.lobbyPlayers(),
      readyIds: this.readyIds(),
      pieces: this.pieces,
      state: this.state,
      stage: this.state ? stages[this.state.stageIndex] : null,
      bodies: this.bodies,
      removed: this.removed,
      snapTick: this.snapTick,
      activePiece: this.activePiece,
      shotPieces: this.shotPieces,
      myTurn: this.phase === 'aiming' && !!this.state && currentPlayer(this.state) === me,
      shotsPerPlayer: this.state ? this.state.shotsPerPlayer : this.shots,
      hostId: me,
    };
  }

  // ---- lobby ----

  setMyPieces(p: PieceData[]): void {
    const me = this.t.selfId;
    this.pieces[me] = p.slice(0, MAX_PIECES).map((x) => ({ ...x, ownerId: me }));
    this.t.send({ t: 'pieces', ownerId: me, pieces: this.pieces[me] });
    this.emit();
  }

  setShots(n: number): void {
    if (this.phase !== 'lobby' || !Number.isFinite(n)) return;
    this.shots = Math.min(MAX_SHOTS, Math.max(MIN_SHOTS, Math.round(n)));
    this.broadcastLobby();
    this.emit();
  }

  /** Returns false (and does nothing) unless every connected player is ready with >= 1 piece. */
  start(): boolean {
    if (this.phase !== 'lobby') return false;
    const players = this.lobbyPlayers();
    const me = this.t.selfId;
    for (const p of players) {
      if (!(this.pieces[p.id]?.length > 0)) return false;
      if (p.id !== me && !this.readySet.has(p.id)) return false;
    }
    this.state = createGame(players, this.shots, stages.length);
    this.phase = 'aiming';
    this.t.send({ t: 'start', state: this.state });
    this.enterStage();
    this.beginTurn();
    this.emit();
    return true;
  }

  /** Back to the lobby after the game ended: keeps players and pieces, clears ready. */
  backToLobby(): void {
    if (this.phase !== 'ended') return;
    this.phase = 'lobby';
    this.state = null;
    this.gameWorld = null;
    this.bodies = [];
    this.removed = [];
    this.snapTick = 0;
    this.activePiece = null;
    this.shotPieces = {};
    this.flight = null;
    this.readySet.clear();
    for (const owner of Object.keys(this.pieces)) if (!this.isMember(owner)) delete this.pieces[owner];
    this.broadcastLobby();
    this.emit();
  }

  // ---- play ----

  select(pieceId: string): void {
    this.handleSelect(this.t.selfId, pieceId);
  }

  shoot(pull: Vec2): void {
    this.handleShot(this.t.selfId, pull);
  }

  tick(): void {
    if (this.phase !== 'flying' || !this.gameWorld || !this.state || !this.flight) return;
    const f = this.flight;
    const events = this.gameWorld.step();
    if (events.length) {
      f.events.push(...events);
      this.state = applyEvents(this.state, f.shooter, events);
    }
    f.ticks++;
    this.snapTick = f.ticks;
    this.bodies = this.gameWorld.snapshot();
    this.removed = this.gameWorld.removed();
    if (f.ticks % SNAP_EVERY === 0) {
      this.t.send({ t: 'snap', tick: f.ticks, bodies: this.bodies, removed: this.removed });
    }
    if (this.gameWorld.isSettled()) this.finishFlight(f);
    this.emit();
  }

  // ---- internals ----

  private lobbyPlayers(): PlayerInfo[] {
    const out: PlayerInfo[] = [{ id: this.t.selfId, name: this.hostName, connected: true }];
    for (const [id, name] of this.guests) out.push({ id, name, connected: true });
    return out;
  }

  private readyIds(): string[] {
    return [this.t.selfId, ...this.readySet];
  }

  private broadcastLobby(to?: string): void {
    this.t.send(
      { t: 'lobby', hostId: this.t.selfId, players: this.lobbyPlayers(), shotsPerPlayer: this.shots, readyIds: this.readyIds() },
      to,
    );
  }

  private emit(): void {
    const v = this.view();
    for (const cb of this.listeners) cb(v);
  }

  private onMsg(m: Msg, from: string): void {
    if (!m || typeof m !== 'object') return;
    try {
      this.dispatch(m, from);
    } catch (e) {
      console.warn('[host] bad message ignored', e);
    }
  }

  private dispatch(m: Msg, from: string): void {
    switch (m.t) {
      case 'hello':
        return this.onHello(from, m.name);
      case 'pieces': {
        if (this.phase !== 'lobby' || !this.isMember(from) || !Array.isArray(m.pieces)) return;
        // The sender's own pieces only (owner is the transport-level sender, never trusted from the payload).
        this.pieces[from] = m.pieces
          .filter(isValidPiece)
          .slice(0, MAX_PIECES)
          .map((p) => ({ ...p, ownerId: from }));
        // Relay to everyone else: guest-to-guest links may not exist, the host link always does.
        for (const g of this.guests.keys()) {
          if (g !== from) this.t.send({ t: 'pieces', ownerId: from, pieces: this.pieces[from] }, g);
        }
        this.readyIfNoPieces(from);
        this.emit();
        return;
      }
      case 'ready':
        if (this.phase !== 'lobby' || !this.guests.has(from)) return;
        if (m.ready) this.readySet.add(from);
        else this.readySet.delete(from);
        this.broadcastLobby();
        this.emit();
        return;
      case 'select':
        return this.handleSelect(from, m.pieceId);
      case 'shot':
        return this.handleShot(from, m.pull);
      default:
        return;
    }
  }

  private isMember(id: string): boolean {
    return id === this.t.selfId || this.guests.has(id);
  }

  private readyIfNoPieces(id: string): void {
    // A guest who drops all pieces cannot stay ready.
    if (!(this.pieces[id]?.length > 0) && this.readySet.delete(id)) this.broadcastLobby();
  }

  private onHello(from: string, name: string): void {
    if (typeof name !== 'string') return;
    const known = this.guests.has(from);
    if (this.phase !== 'lobby') {
      if (!known) this.t.send({ t: 'reject', reason: 'inProgress' }, from);
      return;
    }
    if (!known) {
      if (this.guests.size + 1 >= MAX_PLAYERS) {
        this.t.send({ t: 'reject', reason: 'full' }, from);
        return;
      }
      this.guests.set(from, name.slice(0, 20));
    }
    this.broadcastLobby();
    if (!known) {
      for (const [owner, ps] of Object.entries(this.pieces)) {
        if (owner !== from && ps.length) this.t.send({ t: 'pieces', ownerId: owner, pieces: ps }, from);
      }
    }
    this.emit();
  }

  private onLeave(id: string): void {
    if (!this.guests.has(id)) return;
    if (this.phase === 'lobby') {
      this.guests.delete(id);
      this.readySet.delete(id);
      delete this.pieces[id];
      this.broadcastLobby();
      this.emit();
      return;
    }
    this.guests.delete(id);
    if (!this.state) return;
    const wasCurrent = currentPlayer(this.state) === id;
    this.state = playerLeft(this.state, id);
    if (this.phase === 'aiming') {
      if (wasCurrent || this.state.ended) {
        this.dropActivePiece();
        if (this.state.ended) this.endGame();
        else this.beginTurn();
      } else {
        // Bystander left: keep the shooter's selection, just tell guests about the new player list.
        this.t.send({ t: 'turn', state: this.state });
      }
    }
    // While flying the new state rides along with `settled`; see finishFlight.
    this.emit();
  }

  private omit(bodyId: string): Record<string, string> {
    const { [bodyId]: _gone, ...rest } = this.shotPieces;
    return rest;
  }

  private dropActivePiece(): void {
    if (this.activePiece) {
      this.gameWorld?.removePiece(this.activePiece.bodyId);
      this.shotPieces = this.omit(this.activePiece.bodyId);
    }
    this.activePiece = null;
    this.bodies = this.gameWorld?.snapshot() ?? [];
  }

  private enterStage(): void {
    const st = this.state!;
    this.gameWorld = new GameWorld(stages[st.stageIndex]);
    this.bodies = initialBodies(stages[st.stageIndex]);
    this.removed = [];
    this.snapTick = 0;
    this.shotPieces = {};
    this.t.send({ t: 'stage', stageIndex: st.stageIndex });
  }

  private beginTurn(): void {
    this.phase = 'aiming';
    this.activePiece = null;
    this.flight = null;
    this.t.send({ t: 'turn', state: this.state! });
  }

  private endGame(): void {
    this.phase = 'ended';
    this.activePiece = null;
    this.flight = null;
    this.t.send({ t: 'end', state: this.state! });
  }

  private handleSelect(from: string, pieceId: string): void {
    const st = this.state;
    if (this.phase !== 'aiming' || !st || !this.gameWorld || currentPlayer(st) !== from) return;
    const piece = this.pieces[from]?.find((p) => p.id === pieceId);
    if (!piece) return;
    if (this.activePiece) {
      this.gameWorld.removePiece(this.activePiece.bodyId);
      this.shotPieces = this.omit(this.activePiece.bodyId);
    }
    const bodyId = `shot-${++this.shotSeq}`;
    this.gameWorld.spawnPiece(bodyId, piece.shape);
    this.activePiece = { bodyId, pieceId };
    this.shotPieces = { ...this.shotPieces, [bodyId]: pieceId };
    this.bodies = this.gameWorld.snapshot();
    this.t.send({ t: 'spawn', bodyId, pieceId });
    this.emit();
  }

  private handleShot(from: string, pull: Vec2): void {
    const st = this.state;
    if (this.phase !== 'aiming' || !st || !this.gameWorld || !this.activePiece || currentPlayer(st) !== from) return;
    if (!isFinitePull(pull)) return;
    const impulse = pullToImpulse(pull, this.gameWorld.pieceMass(this.activePiece.bodyId));
    if (!impulse) return;
    this.gameWorld.launch(this.activePiece.bodyId, impulse);
    this.phase = 'flying';
    this.flight = { shooter: from, events: [], ticks: 0 };
    this.emit();
  }

  private finishFlight(f: Flight): void {
    const world = this.gameWorld!;
    let st = this.state!;
    const shooterHere = st.players.find((p) => p.id === f.shooter)?.connected ?? false;
    const cleared = world.targetsRemaining() === 0;
    if (shooterHere) {
      st = endTurn(st, world.targetsRemaining());
    } else if (!st.ended && cleared) {
      // The shooter left mid-flight: playerLeft already moved the turn, so only advance the stage.
      st = st.stageIndex + 1 >= st.stageCount ? { ...st, ended: true } : { ...st, stageIndex: st.stageIndex + 1 };
    }
    const advanced = st.stageIndex !== this.state!.stageIndex;
    this.state = st;
    this.bodies = world.snapshot();
    this.removed = world.removed();
    this.t.send({ t: 'settled', bodies: this.bodies, removed: this.removed, state: st, events: f.events });
    this.activePiece = null;
    this.flight = null;
    if (st.ended) {
      this.endGame();
      return;
    }
    if (advanced) this.enterStage();
    this.beginTurn();
  }
}
