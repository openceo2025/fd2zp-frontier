// 三種ルール循環ボードゲーム — ルールエンジンの型定義
// 座標: square = rank * 8 + file。file 0..7 = a..h、rank 0..7 = 1..8段目。
// 白はrankが増える方向（8段目）へ、黒は減る方向（1段目）へ進む。

import type { Edition } from './edition';

export type Color = 'W' | 'B';
export type Kind = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';
export type PromotionKind = 'Q' | 'R' | 'B' | 'N';
export type Mode = 'chess' | 'go' | 'reversi';
export type Square = number;

export const MODES: readonly Mode[] = ['chess', 'go', 'reversi'];
export const KINDS: readonly Kind[] = ['K', 'Q', 'R', 'B', 'N', 'P'];

/** 盤上の駒。id は反転・昇格しても変わらない（アニメーション・追跡用）。 */
export interface Piece {
  readonly id: number;
  readonly color: Color;
  readonly kind: Kind;
}

export type Cell = Piece | null;
/** 長さ64。index = rank * 8 + file */
export type Board = Cell[];
/** 未配置在庫（盤上の数とは別）。ポーンには限りがないので数えない */
export type Reserve = Record<Exclude<Kind, 'P'>, number>;

export type Move =
  | { type: 'move'; from: Square; to: Square; promotion?: PromotionKind }
  | { type: 'place'; at: Square; kind: Kind }
  | { type: 'pass' };

export interface CastlingRights {
  WK: boolean;
  WQ: boolean;
  BK: boolean;
  BQ: boolean;
}

export interface ChessState {
  /** チェス開始の対局のみ true。移行チェスではキャスリング・2マス前進・アンパッサン禁止。 */
  native: boolean;
  castling: CastlingRights;
  epSquare: Square | null;
  halfmoveClock: number;
  /** このチェスフェーズ内の局面出現回数 */
  repetition: Record<string, number>;
}

export interface GoState {
  passes: number;
  /** この囲碁フェーズ内で出現した色配置（ポジショナル・スーパーコウ判定用） */
  seen: string[];
}

export type EndReason =
  | 'kingCapture'
  | 'checkmate'
  | 'stalemate'
  | 'threefold'
  | 'fiftyMove'
  | 'insufficientMaterial'
  | 'goScore'
  | 'reversiCount'
  | 'resign'
  | 'timeout'
  /** 合意の引き分け */
  | 'agreement';

export interface GameResult {
  /** null は引き分け */
  winner: Color | null;
  reason: EndReason;
  mode: Mode;
  score?: { W: number; B: number };
}

export interface LogEntry {
  ply: number;
  color: Color;
  mode: Mode;
  move: Move;
  text: string;
  /** 強調表示するマス（移動元・移動先、または配置点） */
  squares: Square[];
  /** この手で捕獲・除去されたマス */
  captured: Square[];
  /** リバーシで反転したマス */
  flipped: Square[];
  /** 研究版のみ。移行時を除き、王手を解いた直後の宣言判定に使う。 */
  answeredCheck?: true;
  /** この手の直後に宣言されたルールチェンジ */
  change?: { to: Mode; removed: Square[]; crown?: { retired: Square[]; crowned: Square[]; kings: Record<Color, Square>; alternate?: true } };
}

/**
 * move   : 手番プレイヤーの着手待ち
 * change : 着手（パス含む）を終え、未終局で、着手者がルールを変えられる。変えるかどうかの判断待ち。
 * over   : 終局
 */
export type Stage = 'move' | 'change' | 'over';

export interface GameState {
  /** 正式版の新しい棋譜は必ず版を記録。無指定は旧開発版の棋譜だけ。 */
  edition?: Edition;
  board: Board;
  nextId: number;
  /** 先手の色。プレイヤーの色は一局を通じて固定なので、プレイヤーは色で識別する。 */
  first: Color;
  turn: Color;
  stage: Stage;
  mode: Mode;
  /** 使用したモードの順序（最後が現在のモード） */
  modes: Mode[];
  reserves: Record<Color, Reserve>;
  /** 自分の初期在庫のキングを一度でも配置したか（反転・捕獲後も true を維持） */
  kingPlaced: Record<Color, boolean>;
  /** 捕獲・除去された駒の id。再使用しない。 */
  removed: number[];
  chess: ChessState | null;
  go: GoState | null;
  log: LogEntry[];
  result: GameResult | null;
}
