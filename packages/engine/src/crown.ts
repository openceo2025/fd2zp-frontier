import { opposite, sq } from './board';
import { hasChessMove, insufficientMaterial, isInCheck } from './chess';
import type { Board, ChessState, Color, Square } from './types';

/**
 * 実験版「王の継承」。駒の位置、色、ID と持ち主の手番を変えず、チェスの開始盤を返す。
 * 最初に合法な組を選ぶ。両王が適切な場所にいるなら元の盤をそのまま使う。
 */
export interface Succession {
  board: Board;
  kings: Record<Color, Square>;
  /** 王冠を譲ってポーンになった駒 */
  retired: Square[];
  /** 新しく王冠を受け取った駒 */
  crowned: Square[];
}

const FILES = [4, 3, 5, 2, 6, 1, 7, 0];

function candidates(board: Board, color: Color) {
  const kings: Square[] = [];
  const rest: Square[] = [];
  for (let i = 0; i < 8; i++) {
    for (const file of FILES) {
      const at = sq(file, color === 'W' ? i : 7 - i);
      const p = board[at];
      if (p?.color === color) (p.kind === 'K' ? kings : rest).push(at);
    }
  }
  return { kings, all: [...kings, ...rest] };
}

export function succession(
  original: Board,
  by: Color,
  least: number,
  bothSafe: boolean,
  next = opposite(by),
  natural = false,
): Succession | null {
  return findPair(original, by, least, bothSafe, next, natural, false);
}

/** 研究用。通常の組とは異なる自分の王で最初の合法な組だけを試す。その組で王手なら替えられない。 */
export function quietSuccessor(original: Board, by: Color, least: number): Succession | null {
  const next = opposite(by);
  const pair = findPair(original, by, least, false, next, false, true);
  return pair && !isInCheck(pair.board, next) ? pair : null;
}

function findPair(
  original: Board, by: Color, least: number, bothSafe: boolean, next: Color, natural: boolean,
  skipFirst: boolean,
): Succession | null {
  const a = candidates(original, by);
  const b = candidates(original, opposite(by));
  const short = a.all.length < least || b.all.length < least;
  if (short && !(natural && a.kings.length === 1 && b.kings.length === 1)) return null;
  const originalKings = [...a.kings, ...b.kings];
  const cs: ChessState = {
    native: false,
    castling: { WK: false, WQ: false, BK: false, BQ: false },
    epSquare: null,
    halfmoveClock: 0,
    repetition: {},
  };
  for (const from of short ? a.kings : a.all) {
    for (const to of short ? b.kings : b.all) {
      if (Math.max(Math.abs((from & 7) - (to & 7)), Math.abs((from >> 3) - (to >> 3))) <= 1) continue;
      const retired = originalKings.filter((s) => s !== from && s !== to);
      const crowned = [from, to].filter((s) => original[s]!.kind !== 'K');
      const board = retired.length || crowned.length ? original.slice() : original;
      for (const s of retired) board[s] = { ...original[s]!, kind: 'P' };
      for (const s of crowned) board[s] = { ...original[s]!, kind: 'K' };
      if (isInCheck(board, opposite(next)) || (bothSafe && isInCheck(board, next))) continue;
      if (insufficientMaterial(board) || !hasChessMove(board, next, cs)) continue;
      if (skipFirst) {
        skipFirst = false;
        break;
      }
      const kings = by === 'W' ? { W: from, B: to } : { W: to, B: from };
      return { board, kings, retired, crowned };
    }
  }
  return null;
}
