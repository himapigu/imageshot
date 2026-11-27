import type { BodySnap, PieceData, StageDef } from '../shared/types';
import type { GameState, PlayerInfo } from './rules';
import { GameWorld, SLING_ANCHOR } from '../physics/world';

export interface SessionView {
  phase: 'lobby' | 'aiming' | 'flying' | 'ended';
  players: PlayerInfo[];
  readyIds: string[];
  pieces: Record<string, PieceData[]>;
  state: GameState | null;
  stage: StageDef | null;
  bodies: BodySnap[];
  removed: string[];
  snapTick: number;
  activePiece: { bodyId: string; pieceId: string } | null;
  /** bodyId -> pieceId of every piece spawned on the current stage (launched ones stay in the world). */
  shotPieces: Record<string, string>;
  myTurn: boolean;
  /** Extras for the UI (not in the original brief). */
  shotsPerPlayer: number;
  hostId: string;
}

export const MIN_SHOTS = 1;
export const MAX_SHOTS = 10;

/** Body positions of a freshly built stage (what the host's world holds before any piece spawns). */
export function initialBodies(stage: StageDef): BodySnap[] {
  return new GameWorld(stage).snapshot();
}

/** Where the host's world places a freshly spawned (unlaunched) piece. */
export function spawnedSnap(bodyId: string, piece: PieceData): BodySnap {
  return [bodyId, SLING_ANCHOR.x - piece.shape.grip.x, SLING_ANCHOR.y - piece.shape.grip.y, 0];
}

const isPt = (p: unknown): boolean => {
  const v = p as { x?: unknown; y?: unknown } | null;
  return !!v && typeof v.x === 'number' && typeof v.y === 'number' && Number.isFinite(v.x) && Number.isFinite(v.y);
};

/** Structural check of a received piece (host trusts nothing a guest sends). */
export function isValidPiece(p: unknown): p is PieceData {
  const v = p as PieceData | null;
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || typeof v.sprite !== 'string') return false;
  const s = v.shape;
  if (!s || typeof s !== 'object' || !Array.isArray(s.polygons) || s.polygons.length === 0) return false;
  if (!s.polygons.every((poly) => Array.isArray(poly) && poly.length >= 3 && poly.length <= 8 && poly.every(isPt))) return false;
  if (!Array.isArray(s.hull) || !s.hull.every(isPt)) return false;
  if (!isPt(s.grip) || !isPt(s.halfExtents) || !isPt(s.spriteCentroid)) return false;
  return typeof s.metersPerPixel === 'number' && Number.isFinite(s.metersPerPixel);
}

export function isFinitePull(p: unknown): p is { x: number; y: number } {
  const v = p as { x?: unknown; y?: unknown } | null;
  return !!v && typeof v.x === 'number' && typeof v.y === 'number' && Number.isFinite(v.x) && Number.isFinite(v.y);
}
