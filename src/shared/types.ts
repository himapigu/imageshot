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
