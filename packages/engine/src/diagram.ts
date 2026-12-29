// テスト・デバッグ用: 文字図から任意の局面を作る。
// 行は8段目→1段目の順。K Q R B N P = 白、k q r b n p = 黒、. = 空。空白は無視。

import type { Color, GameState, Kind, Mode, Reserve } from './types';
import { countOnBoard, emptyBoard, opposite, sq } from './board';
import { OFFICIAL_ID } from './edition';
import { FIRST_COLOR, INITIAL_RESERVE, initModeState } from './game';

export interface DiagramOptions {
  edition?: GameState['edition'];
  mode: Mode;
  turn: Color;
  /** 使用済みモードの順序（最後が現在モード）。省略時は [mode]。 */
  modes?: Mode[];
  /** これまでにルールを変えた側（変えた順）。省略時は後手、先手の順。 */
  changedBy?: Color[];
  /** これまでの手数。省略時は20手。 */
  ply?: number;
  /** 先手の色。省略時は modes[0] の開始規則から決まる。 */
  first?: Color;
  reserves?: Partial<Record<Color, Partial<Reserve>>>;
  kingPlaced?: Partial<Record<Color, boolean>>;
  /** チェス開始のチェスか。省略時は、まだルールが変わっていないチェスなら true。 */
  native?: boolean;
}

const KIND_CHARS = 'KQRBNP';

export function fromDiagram(rows: readonly string[], o: DiagramOptions): GameState {
  return diagramForReplay(rows, { ...o, edition: o.edition ?? OFFICIAL_ID });
}

/** 過去の図面検査と棋譜再現用。識別子なしの図面は旧規則を維持する。 */
export function diagramForReplay(rows: readonly string[], o: DiagramOptions): GameState {
  if (rows.length !== 8) throw new Error('8行必要です');
  const board = emptyBoard();
  let nextId = 1;
  rows.forEach((row, i) => {
    const line = row.replace(/\s/g, '');
    if (line.length !== 8) throw new Error(`${8 - i}段目が8文字ではありません: ${row}`);
    for (let f = 0; f < 8; f++) {
      const ch = line[f]!;
      if (ch === '.') continue;
      const upper = ch.toUpperCase();
      if (!KIND_CHARS.includes(upper)) throw new Error(`不明な駒: ${ch}`);
      board[sq(f, 7 - i)] = { id: nextId++, color: ch === upper ? 'W' : 'B', kind: upper as Kind };
    }
  });
  const modes = o.modes ?? [o.mode];
  if (modes[modes.length - 1] !== o.mode) throw new Error('modes の最後は mode と一致させてください');
  const first = o.first ?? FIRST_COLOR[modes[0]!];
  const changedBy = o.changedBy ?? [opposite(first), first];
  const state: GameState = {
    ...(o.edition && { edition: o.edition }),
    board,
    nextId,
    first,
    turn: o.turn,
    stage: 'move',
    mode: o.mode,
    modes: [...modes],
    reserves: {
      W: { ...INITIAL_RESERVE, ...o.reserves?.W },
      B: { ...INITIAL_RESERVE, ...o.reserves?.B },
    },
    kingPlaced: {
      W: o.kingPlaced?.W ?? countOnBoard(board, 'W', 'K') > 0,
      B: o.kingPlaced?.B ?? countOnBoard(board, 'B', 'K') > 0,
    },
    removed: [],
    chess: null,
    go: null,
    // 手数と、だれがルールを変えたかだけを表す仮の棋譜
    log: Array.from({ length: o.ply ?? 20 }, (_, i) => ({
      ply: i + 1,
      color: changedBy[i] ?? first,
      mode: modes[i] ?? o.mode,
      move: { type: 'pass' },
      text: '',
      squares: [],
      captured: [],
      flipped: [],
      ...(modes[i + 1] && { change: { to: modes[i + 1]!, removed: [] } }),
    })),
    result: null,
  };
  initModeState(state, o.native ?? (modes.length === 1 && o.mode === 'chess'));
  return state;
}
