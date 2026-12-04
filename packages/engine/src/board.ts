import type { Board, Color, Kind, Square } from './types';

export const FILES = 'abcdefgh';

export const fileOf = (s: Square): number => s & 7;
export const rankOf = (s: Square): number => s >> 3;
export const sq = (file: number, rank: number): Square => rank * 8 + file;
export const onBoard = (file: number, rank: number): boolean =>
  file >= 0 && file < 8 && rank >= 0 && rank < 8;

export const squareName = (s: Square): string => FILES[fileOf(s)] + String(rankOf(s) + 1);

export function parseSquare(name: string): Square {
  const f = FILES.indexOf(name[0] ?? '');
  const r = Number(name.slice(1)) - 1;
  if (name.length !== 2 || f < 0 || !(r >= 0 && r < 8)) throw new Error(`不正な座標: ${name}`);
  return sq(f, r);
}

export const opposite = (c: Color): Color => (c === 'W' ? 'B' : 'W');

export const ORTHOGONAL: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
export const DIAGONAL: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
export const ALL_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [...ORTHOGONAL, ...DIAGONAL];

export function neighbors4(s: Square): Square[] {
  const f = fileOf(s);
  const r = rankOf(s);
  const out: Square[] = [];
  for (const [df, dr] of ORTHOGONAL) {
    if (onBoard(f + df, r + dr)) out.push(sq(f + df, r + dr));
  }
  return out;
}

export function emptyBoard(): Board {
  return Array.from({ length: 64 }, () => null);
}

/** 盤上の色別（任意で駒種別）の個数。未配置在庫とは別。 */
export function countOnBoard(board: Board, color: Color, kind?: Kind): number {
  let n = 0;
  for (const c of board) if (c && c.color === color && (kind === undefined || c.kind === kind)) n++;
  return n;
}

/** 色だけの配置キー（囲碁の反復判定用。駒種は含めない） */
export function colorKey(board: Board): string {
  let k = '';
  for (const c of board) k += c ? c.color : '.';
  return k;
}
