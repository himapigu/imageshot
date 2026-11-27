import type { GameState, PlayerInfo } from '../game/rules';
import type { BodySnap, PieceData, ScoreEvent, Vec2 } from '../shared/types';

export type Msg =
  | { t: 'hello'; name: string }
  | { t: 'lobby'; hostId: string; players: PlayerInfo[]; shotsPerPlayer: number; readyIds: string[] }
  | { t: 'pieces'; pieces: PieceData[] } // 送信者自身のコマ（≤3）。ホストは全員分を中継
  | { t: 'ready'; ready: boolean }
  | { t: 'settings'; shotsPerPlayer: number }
  | { t: 'start'; state: GameState }
  | { t: 'stage'; stageIndex: number }
  | { t: 'turn'; state: GameState }
  | { t: 'select'; pieceId: string } // 手番者 → ホスト
  | { t: 'spawn'; bodyId: string; pieceId: string } // ホスト → 全員
  | { t: 'shot'; pull: Vec2 } // 手番者 → ホスト
  | { t: 'snap'; tick: number; bodies: BodySnap[]; removed: string[] }
  | { t: 'settled'; bodies: BodySnap[]; removed: string[]; state: GameState; events: ScoreEvent[] }
  | { t: 'end'; state: GameState };
