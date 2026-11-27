# ImageShot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 仲間内 2〜6 人が URL 共有で集まり、自分で撮影/アップロード → 切り抜きした画像をコマにして、共通の塔を交互に撃ち崩すブラウザゲームを GitHub Pages で公開する。

**Architecture:** Vite + TypeScript の静的 SPA（UI フレームワークなし、DOM + Canvas 2D）。ホスト権威型: ホストのブラウザが Planck.js で物理・ターン・得点を計算し、Trystero（WebRTC、Nostr シグナリング）でゲストへスナップショット配信。コマ化（切り抜き → 輪郭 → 凸分解）は各自のブラウザで transformers.js により実行。

**Tech Stack:** Vite 6, TypeScript 5, Vitest 3 (+ jsdom 不要、純関数中心), planck 1.x, trystero (nostr strategy), @huggingface/transformers 3.x, poly-decomp

**Spec:** `docs/superpowers/specs/2026-11-27-imageshot-design.md`

## Global Constraints

- 全ページ `<meta name="robots" content="noindex,nofollow">`
- `vite.config.ts` の `base: './'`（プロジェクトページのサブパスで動くこと）
- サーバーコードなし。外部通信は Nostr リレー（Trystero 既定）、公開 STUN、Hugging Face（モデル取得）のみ
- Trystero `appId = 'imageshot-v1'`、部屋 ID は 12 文字のランダム英数（`crypto.getRandomValues`）、URL は `#room=<id>`
- 1 部屋最大 6 人、1 人のコマ 1〜3 枚
- 画像入力は長辺 1024px に縮小、送信用スプライトは長辺 256px WebP
- コマ面積 `PIECE_AREA = 1.0`（m²）、密度一様 `PIECE_DENSITY = 1.0`
- 凸多角形 1 つあたり頂点 3〜8
- 物理は固定 1/60 秒ステップ、スナップショット 20Hz
- 静止判定: 全動的物体の |v| < 0.05 かつ |ω| < 0.05 が 1 秒継続、または発射から 10 秒
- 得点: 的の破壊/場外 +1000（撃った人）、ブロック破壊 +10
- 1 人あたりの発射数 既定 5（ホストが 1〜10 で変更可）
- 接続タイムアウト 15 秒で「接続できませんでした。同じ Wi-Fi か自宅の Wi-Fi で試してください」
- TURN 設定は localStorage キー `imageshot.turn` のみに保存、リポジトリに含めない
- UI 文言は日本語

## Review Focus

1. 前景が検出されない/ほぼ空のマスク → 四角のままのコマにフォールバックし、クラッシュしない（Task 4 にテスト）
2. 細長い・ギザギザ・複数物体の写真 → 最大連結成分のみ、退化多角形（面積≈0、頂点<3、8 超）を Planck に渡さない（Task 3, 4 にテスト）
3. iPhone の縦撮り写真（EXIF 回転）と 12MP 級の巨大画像 → 正しい向き・縮小してから推論（Task 5 に手動検証）
4. 手番中/飛行中のプレイヤー離脱、ホスト離脱 → 手番スキップで続行 / ゲストに「ホストが退出しました」（Task 7, 9 にテスト）
5. パチンコをほぼ引かずに離す（タップ）・最大以上に引く → 0.3m 未満は発射しない、3m でクランプ（Task 6 にテスト）

---

## File Structure

```
index.html                     noindex meta、#app ルート
vite.config.ts / tsconfig.json / package.json
.github/workflows/deploy.yml   build → Pages
README.md                      遊び方・公開時の注意（repo 公開、robots.txt 非有効、モバイル回線）
src/
  main.ts                      画面遷移（top/lobby/game/result）
  shared/types.ts              Vec2, Mask, PieceShape, PieceData, StageDef, BodySnap 等
  shared/constants.ts          Global Constraints の数値
  piece/mask.ts                2値化・最大連結成分・穴埋め（純関数）
  piece/contour.ts             marching squares・RDP 簡略化（純関数）
  piece/shape.ts               マスク → PieceShape（正規化・凸分解・重心・grip・hull）
  piece/imageIO.ts             File → 向き補正・縮小 canvas、スプライト WebP 出力
  piece/segment.ts             RMBG-1.4 / SlimSAM ラッパ（ブラウザ専用）
  physics/stages/*.json        ステージ定義 3〜5 個
  physics/stages.ts            ステージ読み込み・型付け
  physics/drag.ts              形状依存空気抵抗（純関数）
  physics/launch.ts            引っ張り → 撃力（純関数）
  physics/world.ts             Planck ワールド構築・ステップ・破壊判定・スナップショット
  game/rules.ts                ターン・得点・ステージ進行の状態遷移（純関数）
  net/protocol.ts              Msg 型
  net/transport.ts             Transport インターフェース + Trystero 実装
  net/fakeTransport.ts         テスト用の同一プロセス内ハブ
  game/host.ts                 ホスト制御（rules + world + transport）
  game/client.ts               ゲスト制御（受信・補間用バッファ・入力送信）
  render/renderer.ts           Canvas 描画・補間・スケール
  input/sling.ts               Pointer Events → 引っ張りベクトル
  ui/top.ts ui/lobby.ts ui/cutout.ts ui/game.ts ui/result.ts ui/settings.ts ui/style.css
tests/ ...                     src と同じ構成
```

## Shared Types (Task 1 で作成、全タスクが参照)

```ts
// src/shared/types.ts
export type Vec2 = { x: number; y: number };
export type Polygon = Vec2[];                      // CCW
export interface Mask { width: number; height: number; data: Uint8Array } // 0|1, row-major
export interface PieceShape {
  polygons: Polygon[];   // 凸、各 3..8 頂点、m 単位、重心原点
  hull: Polygon;         // 凸包、重心原点
  grip: Vec2;            // バウンディングボックス中心、重心原点
  halfExtents: Vec2;     // bbox 半幅（m）
  metersPerPixel: number;// スプライト 1px あたり m
  spriteCentroid: Vec2;  // スプライト画像上の重心（px）
}
export interface PieceData { id: string; ownerId: string; shape: PieceShape; sprite: string } // sprite = WebP dataURL
export type Material = 'wood' | 'stone' | 'ice';
export interface StageDef {
  name: string;
  blocks: { id: string; x: number; y: number; w: number; h: number; angle: number; material: Material }[];
  targets: { id: string; x: number; y: number; r: number }[];
}
export type BodySnap = [id: string, x: number, y: number, angle: number];
export type ScoreEvent = { kind: 'target' | 'block'; id: string };
```

---

### Task 1: プロジェクト雛形・公開設定

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.ts`, `src/shared/types.ts`, `src/shared/constants.ts`, `.github/workflows/deploy.yml`, `README.md`, `.gitignore`
- Test: `tests/setup.test.ts`

**Interfaces:**
- Produces: `src/shared/types.ts`（上記の型）、`src/shared/constants.ts`（Global Constraints の数値を `export const` で: `MAX_IMAGE_SIDE=1024, SPRITE_SIDE=256, PIECE_AREA=1.0, PIECE_DENSITY=1.0, MAX_POLY_VERTS=8, PHYS_DT=1/60, SNAPSHOT_HZ=20, SETTLE_SPEED=0.05, SETTLE_TIME=1, SHOT_TIMEOUT=10, TARGET_POINTS=1000, BLOCK_POINTS=10, DEFAULT_SHOTS=5, MAX_PLAYERS=6, MAX_PIECES=3, ROOM_ID_LEN=12, CONNECT_TIMEOUT_MS=15000, SLING_MIN=0.3, SLING_MAX=3, APP_ID='imageshot-v1', TURN_STORAGE_KEY='imageshot.turn'`）

- [ ] **Step 1:** `git init`、`npm create vite@latest . -- --template vanilla-ts` 相当の構成を作り、`planck trystero @huggingface/transformers poly-decomp` と dev に `vitest` を追加
- [ ] **Step 2: Write the failing test** `tests/setup.test.ts`

```ts
import { readFileSync } from 'node:fs';
test('index.html has noindex', () => {
  expect(readFileSync('index.html', 'utf8')).toMatch(/<meta name="robots" content="noindex,nofollow">/);
});
test('vite base is relative', () => {
  expect(readFileSync('vite.config.ts', 'utf8')).toMatch(/base:\s*'\.\/'/);
});
```

- [ ] **Step 3:** `npx vitest run tests/setup.test.ts` → FAIL
- [ ] **Step 4:** `index.html`（noindex、`<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">`）、`vite.config.ts`（`base: './'`）、types/constants、`deploy.yml`（`actions/configure-pages`, `upload-pages-artifact` で `dist`, `deploy-pages`、push to main で起動）、README（遊び方、repo が公開されること、robots.txt はプロジェクトページで効かないこと、モバイル回線同士は繋がりにくいこと）
- [ ] **Step 5:** `npx vitest run` → PASS、`npm run build` → `dist/index.html` 生成
- [ ] **Step 6:** Commit `chore: scaffold vite project with pages deploy and noindex`

### Task 2: マスク処理

**Files:** Create `src/piece/mask.ts` / Test `tests/piece/mask.test.ts`

**Interfaces:**
- Produces: `binarize(alpha: Uint8ClampedArray, width: number, height: number, threshold = 128): Mask`、`largestComponent(m: Mask): Mask`（4 近傍）、`fillHoles(m: Mask): Mask`（外周から到達できない 0 を 1 に）、`maskArea(m: Mask): number`、`cleanMask(alpha, w, h): Mask`（= binarize → largestComponent → fillHoles）

- [ ] **Step 1: Write failing tests**: `binarize` が 127→0 / 128→1；2 つの塊（10px と 30px）から `largestComponent` が 30px の方だけ残す；ドーナツ形に `fillHoles` で穴が埋まり外側は 0 のまま；全 0 入力で `largestComponent` が全 0 を返し例外にならない
- [ ] **Step 2:** `npx vitest run tests/piece/mask.test.ts` → FAIL
- [ ] **Step 3:** 実装（BFS、再帰禁止 — 1024² でスタック溢れするため）
- [ ] **Step 4:** PASS 確認
- [ ] **Step 5:** Commit `feat(piece): mask cleanup`

### Task 3: 輪郭抽出と簡略化

**Files:** Create `src/piece/contour.ts` / Test `tests/piece/contour.test.ts`

**Interfaces:**
- Consumes: `Mask`
- Produces: `traceContour(m: Mask): Vec2[]`（最大成分の外周、px 座標、CCW、閉路の重複端点なし；空マスクは `[]`）、`simplify(points: Vec2[], epsilon: number): Vec2[]`（閉路 RDP）、`polygonArea(p: Vec2[]): number`（符号付き、CCW 正）

- [ ] **Step 1: Write failing tests**: 20×20 の正方形マスク → `simplify(traceContour(m), 1)` が 4 頂点、`polygonArea` が 400±40；円マスク（r=50）→ 簡略化後 8〜40 頂点・面積が πr² ±5%；幅 2px×100px の棒 → 頂点 ≥3 かつ面積 >0（Review Focus 2）；結果が CCW（面積 > 0）
- [ ] **Step 2:** FAIL 確認
- [ ] **Step 3:** marching squares（セル境界をたどる）+ 反復版 RDP で実装。epsilon は呼び出し側指定
- [ ] **Step 4:** PASS 確認
- [ ] **Step 5:** Commit `feat(piece): contour tracing and simplification`

### Task 4: コマ形状の生成

**Files:** Create `src/piece/shape.ts` / Test `tests/piece/shape.test.ts`

**Interfaces:**
- Consumes: `cleanMask`, `traceContour`, `simplify`, `polygonArea`, constants
- Produces: `buildPieceShape(mask: Mask, spriteScale: number): PieceShape`（`spriteScale` = スプライト px / マスク px）、`rectPieceShape(w: number, h: number, spriteScale: number): PieceShape`（フォールバック）、`convexHull(p: Vec2[]): Polygon`

アルゴリズム: 輪郭 → `simplify(eps = max(1.5, 0.01 * 対角長))` → 面積から `scale = sqrt(PIECE_AREA / areaPx)` で m に変換 → `poly-decomp` の `quickDecomp` で凸分解 → 8 頂点超は扇形に分割、面積 < 1e-4 m² の片は捨てる → 全片の面積加重重心を原点に平行移動 → grip = bbox 中心 − 重心、hull = 凸包。マスク面積が全画素の 1% 未満、または有効片 0 なら `rectPieceShape` を返す。

- [ ] **Step 1: Write failing tests**:
  - 正方形マスク: 片の面積合計 ≈ `PIECE_AREA`（±2%）、`grip` ≈ (0,0)（|grip| < 0.01）
  - L 字マスク: |grip| > 0.05（重心とつかむ位置がずれる）
  - 全片が凸・頂点 3〜8・面積 > 1e-4
  - 全 0 マスク / 1 画素マスク → 例外なしで矩形形状、面積合計 ≈ `PIECE_AREA`（Review Focus 1）
  - 細い棒マスク → 有効な片が 1 つ以上（Review Focus 2）
  - 面積が 4 倍の同形マスクでも面積合計は同じ（正規化）
- [ ] **Step 2:** FAIL 確認
- [ ] **Step 3:** 実装
- [ ] **Step 4:** PASS 確認
- [ ] **Step 5:** Commit `feat(piece): build normalized physics shape from mask`

### Task 5: 画像入力と切り抜きモデル

**Files:** Create `src/piece/imageIO.ts`, `src/piece/segment.ts`, `src/piece/makePiece.ts`, `dev/segment.html`（開発用確認ページ、本番ビルドには含めない）

**Interfaces:**
- Produces:
  - `loadImage(file: File): Promise<HTMLCanvasElement>` — `createImageBitmap(file, { imageOrientation: 'from-image' })` で向き補正し、長辺 `MAX_IMAGE_SIDE` に縮小
  - `exportSprite(src: HTMLCanvasElement, mask: Mask): { dataUrl: string; scale: number }` — マスクを alpha にして長辺 `SPRITE_SIDE` の WebP（非対応なら PNG）
  - `preloadRmbg(onProgress: (ratio: number) => void): Promise<void>`
  - `removeBackground(img: HTMLCanvasElement): Promise<Uint8ClampedArray>` — 画像サイズの alpha 0..255。`pipeline('background-removal', 'briaai/RMBG-1.4', { device })`、`device = navigator.gpu ? 'webgpu' : 'wasm'`、WebGPU 失敗時は wasm で再試行
  - `segmentWithPoints(img: HTMLCanvasElement, points: { x: number; y: number; label: 0 | 1 }[]): Promise<Uint8ClampedArray>` — `Xenova/slimsam-77-uniform` を `SamModel` + `AutoProcessor` で初回呼び出し時に遅延ロード、画像埋め込みは同一画像でキャッシュ
  - `makePiece(img: HTMLCanvasElement, alpha: Uint8ClampedArray | null, ownerId: string): PieceData` — `alpha=null` は四角のまま。`cleanMask` → `buildPieceShape` → `exportSprite`、id は `crypto.randomUUID()`

- [ ] **Step 1:** imageIO・segment・makePiece を実装（推論部分は単体テスト対象外）
- [ ] **Step 2:** `dev/segment.html` に ファイル選択 / `capture="environment"` 撮影 / RMBG 実行 / クリック点で SlimSAM / 結果に凸多角形・重心●・grip＋を重ね描き
- [ ] **Step 3: 手動検証**（`npx vite` → `/dev/segment.html`）: (a) 無地背景の小物写真で輪郭が合う (b) iPhone 縦撮り写真が正しい向き (c) 12MP 写真で推論前に 1024 に縮小されている（console に寸法出力）(d) WebGPU なしブラウザ（Firefox 等）で wasm 経路が動く (e) SlimSAM で包含/除外点が効く
- [ ] **Step 4:** `npx vitest run` が引き続き PASS
- [ ] **Step 5:** Commit `feat(piece): image input and in-browser segmentation`

### Task 6: 物理ワールド・空気抵抗・発射

**Files:** Create `src/physics/drag.ts`, `src/physics/launch.ts`, `src/physics/world.ts`, `src/physics/stages.ts`, `src/physics/stages/01.json`〜`03.json` / Test `tests/physics/*.test.ts`

**Interfaces:**
- Consumes: `PieceShape`, `StageDef`, `BodySnap`, `ScoreEvent`, constants
- Produces:
  - `dragForce(hullWorld: Vec2[], centroidWorld: Vec2, vel: Vec2, k: number): { force: Vec2; point: Vec2 }` — 速度に垂直な軸への hull 投影幅 `w`、`force = -k * w * |v| * v`、作用点 = 投影区間の中点を通り速度方向に沿った直線と重心の最近点（重心からのずれがトルクを生む）。`|v| < 1e-3` なら力 0
  - `DRAG_K = 0.02`（初期値、Step 6 で調整）
  - `pullToImpulse(pull: Vec2, mass: number): Vec2 | null` — `|pull| < SLING_MIN` は `null`、`SLING_MAX` でクランプ、向きは pull の逆、`LAUNCH_K = 9` × mass × 長さ
  - `stages: StageDef[]`（JSON を import）
  - `class GameWorld`:
    - `constructor(stage: StageDef)` — 地面 y=0、幅 60m、パチンコ基点 `SLING_ANCHOR = {x:6,y:4}`。材質表 `wood {density:0.6, hp:30}`, `stone {2.0, 80}`, `ice {0.9, 15}`、的 `hp 20`
    - `spawnPiece(id: string, shape: PieceShape): void` — grip が `SLING_ANCHOR` に来る位置、角度 0、静止（重力無効）で置く
    - `launch(id: string, impulse: Vec2): void` — 重力有効化、`applyLinearImpulse(impulse, gripWorldPoint)`
    - `step(): ScoreEvent[]` — `PHYS_DT` で 1 ステップ、飛行中のコマに `dragForce` 適用、post-solve の法線撃力合計を hp から減算し 0 以下を破壊、x<-5 / x>65 / y<-5 の的は場外破壊
    - `isSettled(): boolean`（`SETTLE_SPEED` を `SETTLE_TIME` 継続 or `SHOT_TIMEOUT`）
    - `snapshot(): BodySnap[]`、`applySnapshot(s: BodySnap[]): void`、`removed(): string[]`（破壊済み id）、`targetsRemaining(): number`

- [ ] **Step 1: Write failing tests**
  - drag: 長さ 2×幅 0.2 の棒、横向き（幅 2 が速度に垂直）の抗力の大きさ > 縦向き の 5 倍以上；`|v|=0` で 0
  - launch: `pullToImpulse({x:-0.1,y:0},1) === null`（Review Focus 5）；`{x:-10,y:0}` と `{x:-3,y:0}` が同じ大きさ；pull `{x:-1,y:-1}` → 撃力 x>0, y>0
  - world: 正方形コマを発射して 30 ステップ後 |ω| < 0.01；L 字コマは |ω| > 0.5
  - world: 同じ撃力で正方形コマと細長い棒（長辺が進行方向に垂直）を撃ち、地面到達 x が棒の方が 10% 以上短い
  - world: `snapshot()` → 別インスタンスに `applySnapshot()` → 両者の `snapshot()` が一致
  - world: ステージ 01 を何もせず 120 ステップ → 破壊イベント 0（初期配置で自壊しない）
- [ ] **Step 2:** FAIL 確認
- [ ] **Step 3:** 実装、ステージ JSON を 3 個作成（それぞれ的 2〜4 個）
- [ ] **Step 4:** PASS 確認
- [ ] **Step 5:** Commit `feat(physics): world, shape-dependent drag, sling launch`
- [ ] **Step 6:** `dev/physics.html` で正方形/L 字/棒を並べて撃ち、「形で飛距離が 2〜3 割変わる」程度に `DRAG_K` を調整。値を変えたらテストを再実行して Commit `tune(physics): drag coefficient`

### Task 7: ゲームルール

**Files:** Create `src/game/rules.ts` / Test `tests/game/rules.test.ts`

**Interfaces:**
- Consumes: `ScoreEvent`, constants
- Produces:

```ts
export interface PlayerInfo { id: string; name: string; connected: boolean }
export interface GameState {
  players: PlayerInfo[]; turnOrder: string[]; shotsPerPlayer: number;
  shotsTaken: Record<string, number>; scores: Record<string, number>;
  currentIndex: number; stageIndex: number; stageCount: number; ended: boolean;
}
export function createGame(players: PlayerInfo[], shotsPerPlayer: number, stageCount: number): GameState
export function currentPlayer(s: GameState): string | null
export function applyEvents(s: GameState, shooterId: string, events: ScoreEvent[]): GameState
export function endTurn(s: GameState, targetsRemaining: number): GameState   // stageAdvanced は stageIndex の変化で判定
export function playerLeft(s: GameState, id: string): GameState
```

- [ ] **Step 1: Write failing tests**: 3 人・各 2 発で順番が A,B,C,A,B,C、6 ターン後 `ended`；target イベントで +1000、block で +10；`targetsRemaining=0` で `stageIndex+1`、最終ステージで 0 なら `ended`；手番中の B が `playerLeft` → `currentPlayer` が C（Review Focus 4）、以後 B は飛ばされ、B の残り発射は終了判定に数えない；全員離脱で `ended`
- [ ] **Step 2:** FAIL 確認
- [ ] **Step 3:** 実装（イミュータブル更新）
- [ ] **Step 4:** PASS 確認
- [ ] **Step 5:** Commit `feat(game): turn and scoring rules`

### Task 8: 通信層

**Files:** Create `src/net/protocol.ts`, `src/net/transport.ts`, `src/net/fakeTransport.ts` / Test `tests/net/fakeTransport.test.ts`

**Interfaces:**
- Produces:

```ts
// protocol.ts
export type Msg =
  | { t: 'hello'; name: string }
  | { t: 'lobby'; hostId: string; players: PlayerInfo[]; shotsPerPlayer: number; readyIds: string[] }
  | { t: 'pieces'; pieces: PieceData[] }                 // 送信者自身のコマ（≤3）。ホストは全員分を中継
  | { t: 'ready'; ready: boolean }
  | { t: 'settings'; shotsPerPlayer: number }
  | { t: 'start'; state: GameState }
  | { t: 'stage'; stageIndex: number }
  | { t: 'turn'; state: GameState }
  | { t: 'select'; pieceId: string }                    // 手番者 → ホスト
  | { t: 'spawn'; bodyId: string; pieceId: string }      // ホスト → 全員
  | { t: 'shot'; pull: Vec2 }                           // 手番者 → ホスト
  | { t: 'snap'; tick: number; bodies: BodySnap[]; removed: string[] }
  | { t: 'settled'; bodies: BodySnap[]; removed: string[]; state: GameState; events: ScoreEvent[] }
  | { t: 'end'; state: GameState };

// transport.ts
export interface Transport {
  selfId: string;
  send(msg: Msg, to?: string): void;            // to 省略で全員
  onMessage(cb: (msg: Msg, from: string) => void): void;
  onPeerJoin(cb: (id: string) => void): void;
  onPeerLeave(cb: (id: string) => void): void;
  leave(): void;
}
export function newRoomId(): string             // ROOM_ID_LEN 文字
export function createTrysteroTransport(roomId: string): Transport
// joinRoom({ appId: APP_ID, rtcConfig: { iceServers } }, roomId) from 'trystero/nostr'
// iceServers = 公開 STUN (stun:stun.l.google.com:19302) + localStorage[TURN_STORAGE_KEY] の JSON（あれば）
// makeAction('msg') 1 本に Msg を載せる（Trystero が大きなペイロードを自動分割する）

// fakeTransport.ts
export function createFakeHub(): { connect(id: string): Transport; disconnect(id: string): void }
```

- [ ] **Step 1: Write failing tests**（fake）: 3 ノード接続で broadcast が自分以外に届く；`to` 指定は 1 ノードだけ；`disconnect` で他ノードに `onPeerLeave`；後から connect したノードで既存ノードに `onPeerJoin`
- [ ] **Step 2:** FAIL 確認
- [ ] **Step 3:** 実装
- [ ] **Step 4:** PASS 確認。`newRoomId()` の長さと文字種のテストも追加
- [ ] **Step 5:** 手動: 2 つのブラウザタブで `createTrysteroTransport` 同士が hello を交換できる（dev ページか console）
- [ ] **Step 6:** Commit `feat(net): message protocol and trystero transport`

### Task 9: ホスト・ゲスト制御

**Files:** Create `src/game/host.ts`, `src/game/client.ts` / Test `tests/game/session.test.ts`

**Interfaces:**
- Consumes: `Transport`, `Msg`, `GameWorld`, `stages`, rules 関数, `pullToImpulse`
- Produces:

```ts
export class HostSession {
  constructor(t: Transport, hostName: string)
  setMyPieces(p: PieceData[]): void
  setShots(n: number): void
  start(): void                     // 全員 ready & 1 枚以上
  select(pieceId: string): void     // ホスト自身が手番のとき
  shoot(pull: Vec2): void
  tick(): void                      // 外部ループから PHYS_DT 毎（テストでは手動呼び出し）
  on(ev: 'update', cb: (view: SessionView) => void): void
}
export class ClientSession {
  constructor(t: Transport, name: string)
  setMyPieces(p: PieceData[]): void
  setReady(r: boolean): void
  select(pieceId: string): void
  shoot(pull: Vec2): void
  on(ev: 'update', cb: (view: SessionView) => void): void
  on(ev: 'hostLeft', cb: () => void): void
}
export interface SessionView {
  phase: 'lobby' | 'aiming' | 'flying' | 'ended';
  players: PlayerInfo[]; readyIds: string[]; pieces: Record<string, PieceData[]>;
  state: GameState | null; stage: StageDef | null;
  bodies: BodySnap[]; removed: string[]; snapTick: number;
  activePiece: { bodyId: string; pieceId: string } | null;
  myTurn: boolean;
}
```

ホストは `shot` を受けたら送信者が `currentPlayer` か検証、飛行中は 3 tick ごとに `snap`（60/20）、`isSettled` で `settled` → `endTurn` → ステージ進行時は新 `GameWorld` と `stage` 送信。ゲストの `onPeerLeave` を `playerLeft` に流す。ホスト id は `lobby.hostId`、ゲストはその id の `onPeerLeave` で `hostLeft`。ゲームは `start` 後の参加を拒否（hello に lobby を返さない）、`MAX_PLAYERS` 超も拒否。

- [ ] **Step 1: Write failing tests**（fakeHub + 1 ホスト + 2 ゲスト、`tick()` を手動ループ）:
  - 全員 ready → start → ゲスト両方の view が `aiming`、`state.turnOrder` 一致
  - 手番でないゲストの `shoot` はホストが無視
  - 手番者が select → shoot → tick を settled まで回す → 全員の `bodies` がホストの `world.snapshot()` と一致、手番が次へ
  - 飛行中に手番者が disconnect → ゲームは継続し次の手番へ（Review Focus 4）
  - ホスト disconnect → ゲストに `hostLeft`（Review Focus 4）
  - start 後の新規 connect は players に入らない
- [ ] **Step 2:** FAIL 確認
- [ ] **Step 3:** 実装
- [ ] **Step 4:** PASS 確認
- [ ] **Step 5:** Commit `feat(game): host-authoritative session over transport`

### Task 10: 描画とパチンコ入力

**Files:** Create `src/render/renderer.ts`, `src/input/sling.ts` / Test `tests/input/sling.test.ts`, `tests/render/interp.test.ts`

**Interfaces:**
- Consumes: `SessionView`, `StageDef`, `PieceData`, `SLING_ANCHOR`, `SLING_MAX`
- Produces:
  - `interpolate(a: BodySnap[], b: BodySnap[], t: number): BodySnap[]`（角度は最短経路で補間、b にない id は除外）
  - `class Renderer { constructor(canvas: HTMLCanvasElement); resize(): void; worldToScreen(p: Vec2): Vec2; screenToWorld(p: Vec2): Vec2; draw(view: SessionView, now: number, aim: Vec2 | null): void }` — ワールド 60×25m をアスペクト維持で収める、devicePixelRatio 対応。コマはスプライトを `spriteCentroid` 基準・`metersPerPixel` で描画、ブロックは材質色、的は円
  - `attachSling(canvas: HTMLCanvasElement, r: Renderer, enabled: () => boolean, onAim: (pull: Vec2 | null) => void, onRelease: (pull: Vec2) => void): () => void` — Pointer Events、`setPointerCapture`、押下は基点から 2m 以内のみ開始、pull を `SLING_MAX` にクランプ、`SLING_MIN` 未満で離したら `onRelease` を呼ばない
  - `clampPull(p: Vec2): Vec2`

- [ ] **Step 1: Write failing tests**: `clampPull({x:-10,y:0})` の長さ = 3；`interpolate` で角度 3.1 → -3.1 の中点が ±π 付近（0 ではない）；b にない id は結果に出ない
- [ ] **Step 2:** FAIL 確認
- [ ] **Step 3:** 実装
- [ ] **Step 4:** PASS 確認
- [ ] **Step 5:** Commit `feat(render): canvas renderer and sling input`

### Task 11: 画面（トップ・ロビー・切り抜き・ゲーム・結果・設定）

**Files:** Create `src/ui/*.ts`, `src/ui/style.css`, Modify `src/main.ts`

**Interfaces:**
- Consumes: すべての前タスク
- Produces: 画面遷移 `top → lobby → game → result → lobby`

画面の要件:
- **top**: 名前入力（localStorage 記憶）。`#room` なし →「部屋を作る」で `newRoomId()` して hash を設定しホストとして lobby へ。`#room` あり →「参加する」。「切り抜きモデルを先に読み込む（Wi-Fi 推奨・約 数十MB）」ボタン + 進捗バー。設定ボタン
- **lobby**: 参加者一覧と ready 状態、招待 URL コピーボタン（`navigator.clipboard`、失敗時はテキスト選択）、自分のコマ枠 3 つ（各枠: 「写真を選ぶ」`accept="image/*"` / 「撮影する」`capture="environment"` / 削除）、ホストのみ発射数（1〜10）と「開始」（全員 ready かつ 1 枚以上で有効）。「無地の背景の上に置いて撮ると綺麗に切り抜けます」表示。`CONNECT_TIMEOUT_MS` 内にホストの `lobby` が来なければ接続失敗メッセージ
- **cutout**（lobby からのモーダル）: 画像表示 → 自動で RMBG（処理中表示）→ 結果プレビュー（重心●・grip＋）。ボタン「OK」「点で指定し直す」（タップで包含、長押し or 切替ボタンで除外 → SlimSAM）「切り抜かずに使う」。RMBG が例外（メモリ不足等）なら SlimSAM か四角を案内
- **game**: canvas 全画面、上部スコアボード・手番表示・残り発射数、自分の手番時は下部にコマ 3 枚のサムネイル（選択 → `select`）、パチンコ。縦向き時は「横にしてください」オーバーレイ。`touch-action: none`。`hostLeft` で「ホストが退出しました」→ top へ
- **result**: 順位とスコア、ホストのみ「もう一回」（コマは保持）
- **settings**: TURN の URL / ユーザー名 / パスワード入力 → `localStorage[TURN_STORAGE_KEY]` に JSON 保存、「この情報はこのブラウザにだけ保存されます」表示

- [ ] **Step 1:** 実装
- [ ] **Step 2:** `npm run build` 成功、`npx vitest run` 全 PASS
- [ ] **Step 3: 手動検証**（`npx vite --host`）: PC 2 タブで部屋作成 → 参加 → 各自 1〜3 枚登録 → 5 発ずつ → 結果 → もう一回、まで通しで遊べる。スマホ（同じ Wi-Fi、`--host` の LAN URL。カメラには HTTPS が必要なので、`@vitejs/plugin-basic-ssl` を dev 限定で使うか、Pages 公開後に確認）で撮影 → 切り抜き → 発射できる
- [ ] **Step 4:** Commit `feat(ui): screens and full game flow`

### Task 12: 公開と実機確認

**Files:** Modify `README.md`（必要に応じ）

- [ ] **Step 1:** GitHub に repo 作成・push（ユーザー確認の上）、Settings → Pages → Source を GitHub Actions に（ユーザーが操作）
- [ ] **Step 2:** Actions 成功、公開 URL で `<meta name="robots" content="noindex,nofollow">` を確認
- [ ] **Step 3: 実機確認**: 公開 URL で PC + スマホ（iOS Safari と Android Chrome 各 1 台以上が望ましい）で 1 ゲーム通す。撮影・切り抜き時間・横向き操作・接続失敗メッセージ（モバイル回線同士）を確認し、問題を記録
- [ ] **Step 4:** 修正があれば Commit `fix: ...`
