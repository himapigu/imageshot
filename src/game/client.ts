import type { Transport } from '../net/transport';
import type { Msg } from '../net/protocol';
import type { BodySnap, PieceData, Vec2 } from '../shared/types';
import { CONNECT_TIMEOUT_MS, MAX_PIECES } from '../shared/constants';
import { stages } from '../physics/stages';
import { currentPlayer } from './rules';
import type { GameState, PlayerInfo } from './rules';
import { initialBodies, isValidPiece, spawnedSnap } from './view';
import type { SessionView } from './view';

export type { SessionView } from './view';

/**
 * Guest session: renders what the host sends, forwards inputs. Own peer id is read lazily
 * from the transport (Trystero: '' until `t.ready`), so prefer `await ClientSession.create(...)`.
 */
export class ClientSession {
  private hostId = '';
  private lobbyPlayers: PlayerInfo[] = [];
  private readyIds: string[] = [];
  private shots = 0;
  private pieces: Record<string, PieceData[]> = {};
  private phase: SessionView['phase'] = 'lobby';
  private state: GameState | null = null;
  private stageIndex = -1;
  private bodies: BodySnap[] = [];
  private removed: string[] = [];
  private snapTick = 0;
  private activePiece: { bodyId: string; pieceId: string } | null = null;
  private shotPieces: Record<string, string> = {};
  private myReady = false;
  private announced = false;
  private timer: ReturnType<typeof setTimeout> | null;
  private updateCbs: ((v: SessionView) => void)[] = [];
  private hostLeftCbs: (() => void)[] = [];
  private failedCbs: (() => void)[] = [];
  private rejectedCbs: ((reason: 'full' | 'inProgress') => void)[] = [];

  constructor(private t: Transport, private name: string) {
    t.onPeerJoin((id) => t.send({ t: 'hello', name: this.name }, id));
    t.onMessage((m, from) => this.onMsg(m, from));
    t.onPeerLeave((id) => this.onLeave(id));
    this.timer = setTimeout(() => {
      this.timer = null;
      for (const cb of this.failedCbs) cb();
    }, CONNECT_TIMEOUT_MS);
  }

  /** Waits for the transport to know its own id before handing out the session. */
  static async create(t: Transport, name: string): Promise<ClientSession> {
    const s = new ClientSession(t, name);
    if (t.ready) await t.ready;
    return s;
  }

  on(ev: 'update', cb: (view: SessionView) => void): void;
  on(ev: 'hostLeft', cb: () => void): void;
  on(ev: 'connectFailed', cb: () => void): void;
  on(ev: 'rejected', cb: (reason: 'full' | 'inProgress') => void): void;
  on(
    ev: 'update' | 'hostLeft' | 'connectFailed' | 'rejected',
    cb: (() => void) | ((view: SessionView) => void) | ((reason: 'full' | 'inProgress') => void),
  ): void {
    if (ev === 'update') this.updateCbs.push(cb as (v: SessionView) => void);
    else if (ev === 'hostLeft') this.hostLeftCbs.push(cb as () => void);
    else if (ev === 'rejected') this.rejectedCbs.push(cb as (reason: 'full' | 'inProgress') => void);
    else this.failedCbs.push(cb as () => void);
  }

  leave(): void {
    this.clearTimer();
    this.t.leave();
  }

  view(): SessionView {
    const me = this.t.selfId;
    return {
      phase: this.phase,
      players: this.state ? this.state.players : this.lobbyPlayers,
      readyIds: this.readyIds,
      pieces: this.pieces,
      state: this.state,
      stage: this.state ? stages[this.stageIndex < 0 ? this.state.stageIndex : this.stageIndex] : null,
      bodies: this.bodies,
      removed: this.removed,
      snapTick: this.snapTick,
      activePiece: this.activePiece,
      shotPieces: this.shotPieces,
      myTurn: this.phase === 'aiming' && !!this.state && currentPlayer(this.state) === me,
      shotsPerPlayer: this.state ? this.state.shotsPerPlayer : this.shots,
      hostId: this.hostId,
    };
  }

  setMyPieces(p: PieceData[]): void {
    const me = this.t.selfId;
    this.pieces[me] = p.slice(0, MAX_PIECES).map((x) => ({ ...x, ownerId: me }));
    this.t.send({ t: 'pieces', ownerId: me, pieces: this.pieces[me] });
    this.emit();
  }

  setReady(r: boolean): void {
    this.myReady = r;
    this.t.send({ t: 'ready', ready: r });
  }

  select(pieceId: string): void {
    this.t.send({ t: 'select', pieceId });
  }

  shoot(pull: Vec2): void {
    this.t.send({ t: 'shot', pull });
  }

  // ---- internals ----

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private emit(): void {
    const v = this.view();
    for (const cb of this.updateCbs) cb(v);
  }

  private onLeave(id: string): void {
    if (this.hostId && id === this.hostId) {
      for (const cb of this.hostLeftCbs) cb();
    }
  }

  private setStage(i: number): void {
    this.stageIndex = i;
    this.bodies = initialBodies(stages[i]);
    this.removed = [];
    this.snapTick = 0;
    this.shotPieces = {};
  }

  private onMsg(m: Msg, from: string): void {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'pieces') return this.onPieces(m.ownerId, m.pieces, from);
    if (m.t === 'reject') {
      // Only the host rejects; a lobby broadcast may already have told us who the host is.
      const fromHost = !this.hostId || from === this.hostId;
      if (fromHost && !this.lobbyPlayers.some((p) => p.id === this.t.selfId) && (m.reason === 'full' || m.reason === 'inProgress')) {
        this.clearTimer();
        for (const cb of this.rejectedCbs) cb(m.reason);
      }
      return;
    }
    if (m.t === 'lobby') return this.onLobby(m, from);
    if (!this.hostId || from !== this.hostId) return; // everything else is host-only
    switch (m.t) {
      case 'start':
        this.state = m.state;
        this.phase = 'aiming';
        this.activePiece = null;
        this.setStage(m.state.stageIndex);
        break;
      case 'stage':
        if (!stages[m.stageIndex]) return;
        this.setStage(m.stageIndex);
        break;
      case 'turn': {
        // Same player, same shot count: a refresh (e.g. a bystander left), so the selection stays.
        const prev = this.state && currentPlayer(this.state);
        const cur = currentPlayer(m.state);
        const same =
          this.phase === 'aiming' && !!cur && prev === cur && this.state!.shotsTaken[cur] === m.state.shotsTaken[cur];
        this.state = m.state;
        this.phase = 'aiming';
        if (!same && this.activePiece) {
          const gone = this.activePiece.bodyId;
          this.bodies = this.bodies.filter((b) => b[0] !== gone);
          this.dropShot(gone);
          this.activePiece = null;
        }
        break;
      }
      case 'spawn':
        this.onSpawn(m.bodyId, m.pieceId);
        break;
      case 'snap':
        if (m.tick < this.snapTick && this.phase === 'flying') return; // stale
        this.phase = 'flying';
        this.snapTick = m.tick;
        this.bodies = m.bodies;
        this.removed = m.removed;
        break;
      case 'settled':
        this.phase = 'flying';
        this.bodies = m.bodies;
        this.removed = m.removed;
        this.state = m.state;
        this.activePiece = null; // launched: the body stays in the world
        break;
      case 'end':
        this.state = m.state;
        this.phase = 'ended';
        this.activePiece = null;
        break;
      default:
        return;
    }
    this.emit();
  }

  private dropShot(bodyId: string): void {
    const { [bodyId]: _gone, ...rest } = this.shotPieces;
    this.shotPieces = rest;
  }

  private onSpawn(bodyId: string, pieceId: string): void {
    if (!this.state) return;
    if (this.activePiece) {
      this.bodies = this.bodies.filter((b) => b[0] !== this.activePiece!.bodyId);
      this.dropShot(this.activePiece.bodyId);
    }
    this.activePiece = { bodyId, pieceId };
    this.shotPieces = { ...this.shotPieces, [bodyId]: pieceId };
    const owner = currentPlayer(this.state);
    const piece = owner ? this.pieces[owner]?.find((p) => p.id === pieceId) : undefined;
    if (piece) this.bodies = [...this.bodies, spawnedSnap(bodyId, piece)];
  }

  private onLobby(m: Extract<Msg, { t: 'lobby' }>, from: string): void {
    if (m.hostId !== from) return;
    if (this.phase !== 'lobby' && this.phase !== 'ended') return;
    this.hostId = from;
    this.clearTimer();
    if (this.phase === 'ended') {
      this.phase = 'lobby';
      this.state = null;
      this.stageIndex = -1;
      this.bodies = [];
      this.removed = [];
      this.snapTick = 0;
      this.shotPieces = {};
      this.activePiece = null;
      this.myReady = false;
    }
    this.lobbyPlayers = m.players;
    this.readyIds = m.readyIds;
    this.shots = m.shotsPerPlayer;
    const ids = new Set(m.players.map((p) => p.id));
    for (const owner of Object.keys(this.pieces)) if (owner !== this.t.selfId && !ids.has(owner)) delete this.pieces[owner];
    if (!this.announced && ids.has(this.t.selfId)) {
      // The host knows us now: resend anything we set before that (it was dropped as coming from a non-member).
      this.announced = true;
      const mine = this.pieces[this.t.selfId];
      if (mine) this.t.send({ t: 'pieces', ownerId: this.t.selfId, pieces: mine });
      if (this.myReady) this.t.send({ t: 'ready', ready: true });
    }
    this.emit();
  }

  /** Own pieces arrive direct from `ownerId`, or relayed by the host (the only link guaranteed to exist). */
  private onPieces(owner: string, ps: PieceData[], from: string): void {
    if (!Array.isArray(ps) || typeof owner !== 'string') return;
    const relayed = !!this.hostId && from === this.hostId;
    if (!relayed && owner !== from) return;
    if (owner === this.t.selfId) return; // never overwrite our own pieces from the network
    if (this.state) return; // pieces are fixed once the game started
    this.pieces[owner] = ps
      .filter(isValidPiece)
      .slice(0, MAX_PIECES)
      .map((p) => ({ ...p, ownerId: owner }));
    this.emit();
  }
}
