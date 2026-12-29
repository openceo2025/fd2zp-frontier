// 対局全体の進行: 開始、着手、終局判定、ルールチェンジ（RULEBOOK 第3・7・8・9・10章）
// 関数はすべて純粋関数で、入力の状態を書き換えず新しい状態を返す。

import type {
  Board,
  ChessState,
  Color,
  GameResult,
  GameState,
  Kind,
  LogEntry,
  Mode,
  Move,
  Piece,
  Reserve,
  Square,
} from './types';
import { KINDS } from './types';
import { colorKey, countOnBoard, emptyBoard, opposite, parseSquare, sq, squareName } from './board';
import {
  type ChessMove,
  applyChessMove,
  chessPositionKey,
  hasChessMove,
  initialCastling,
  insufficientMaterial,
  isInCheck,
  legalChessMoves,
  nextChessState,
} from './chess';
import { goLegalPoints, goPlace, goResult, zeroLibertyStones } from './go';
import { reversiFlips, reversiLegalPoints } from './reversi';
import { GUARD_STUDY_ID, OFFICIAL, OFFICIAL_ID, trialSettings, type Edition } from './edition';
import { quietSuccessor, succession } from './crown';

export const INITIAL_RESERVE: Readonly<Reserve> = Object.freeze({ K: 1, Q: 1, R: 2, B: 2, N: 2 });
/** 盤上の自分のポーンがこの数になったら、次はキングを置く（第7.1節） */
export const KING_AFTER = 8;
/** 囲碁で白に足す目（第4章） */
export const KOMI = 2.5;
/** 開始モードごとの先手の色（第3章） */
export const FIRST_COLOR: Readonly<Record<Mode, Color>> = Object.freeze({ chess: 'W', go: 'B', reversi: 'B' });
/** 変えられる向き（第8.3節） */
export const NEXT_MODE: Readonly<Record<Mode, Mode>> = Object.freeze({ chess: 'go', go: 'reversi', reversi: 'chess' });
/** 正式版の入口。2番目のルールを変える期限はない。 */
export const REVERSI_ENTRY = OFFICIAL.reversiPoints;
/** 旧v1.3の棋譜再生専用。 */
export const LEGACY_CHANGE_BY = 35;
/** 旧v1.3の棋譜再生専用。 */
export const LEGACY_REVERSI_ENTRY = 5;

export type RuleErrorCode =
  | 'gameOver'
  | 'wrongStage'
  | 'illegalMove'
  | 'promotionRequired'
  | 'noReserve'
  | 'kingRequired'
  | 'passNotAllowed'
  | 'repetition'
  | 'changeNotAllowed'
  | 'changeRequired';

export class RuleError extends Error {
  readonly code: RuleErrorCode;
  constructor(code: RuleErrorCode, message: string) {
    super(message);
    this.name = 'RuleError';
    this.code = code;
  }
}

const emptyReserve = (): Reserve => ({ K: 0, Q: 0, R: 0, B: 0, N: 0 });

// ---------------------------------------------------------------- 開始

/** 新しい対局は必ず正式ルール。指定のある研究データも同じエンジンで再現する。 */
export function newGame(start: Mode, edition: Edition = OFFICIAL_ID): GameState {
  return gameForReplay(start, edition);
}

/** 版の記録がない開発時の棋譜だけ、当時の規則（v1.3）で再生する。 */
export function gameForReplay(start: Mode, edition: Edition | undefined): GameState {
  trialSettings(edition); // 未知の版を正式版として進めない。
  const board = emptyBoard();
  let nextId = 1;
  const put = (s: Square, color: Color, kind: Kind) => {
    board[s] = { id: nextId++, color, kind };
  };
  const reserves: Record<Color, Reserve> = { W: { ...INITIAL_RESERVE }, B: { ...INITIAL_RESERVE } };
  const kingPlaced: Record<Color, boolean> = { W: false, B: false };

  if (start === 'chess') {
    const back: Kind[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
    for (let f = 0; f < 8; f++) {
      put(sq(f, 0), 'W', back[f]!);
      put(sq(f, 1), 'W', 'P');
      put(sq(f, 6), 'B', 'P');
      put(sq(f, 7), 'B', back[f]!);
    }
    reserves.W = emptyReserve();
    reserves.B = emptyReserve();
    kingPlaced.W = kingPlaced.B = true;
  } else if (start === 'reversi') {
    // 標準の中央4石。すべてポーン。
    put(parseSquare('d4'), 'W', 'P');
    put(parseSquare('e5'), 'W', 'P');
    put(parseSquare('d5'), 'B', 'P');
    put(parseSquare('e4'), 'B', 'P');
  }

  const state: GameState = {
    ...(edition && { edition }),
    board,
    nextId,
    first: FIRST_COLOR[start],
    turn: FIRST_COLOR[start],
    stage: 'move',
    mode: start,
    modes: [start],
    reserves,
    kingPlaced,
    removed: [],
    chess: null,
    go: null,
    log: [],
    result: null,
  };
  initModeState(state, start === 'chess');
  return state;
}

const chessStart = (board: Board, native: boolean): ChessState => ({
  native,
  castling: initialCastling(board, native),
  epSquare: null,
  halfmoveClock: 0,
  repetition: {},
});

/** state.mode に合わせてモード固有状態を初期化する（state を直接書き換える内部関数） */
export function initModeState(state: GameState, nativeChess: boolean): void {
  state.chess = null;
  state.go = null;
  if (state.mode === 'chess') {
    const cs = chessStart(state.board, nativeChess);
    cs.repetition[chessPositionKey(state.board, state.turn, cs)] = 1;
    state.chess = cs;
  } else if (state.mode === 'go') {
    state.go = { passes: 0, seen: [colorKey(state.board)] };
  }
}

function cloneState(s: GameState): GameState {
  return {
    ...s,
    board: s.board.slice(),
    modes: [...s.modes],
    reserves: { W: { ...s.reserves.W }, B: { ...s.reserves.B } },
    kingPlaced: { ...s.kingPlaced },
    removed: [...s.removed],
    chess: s.chess && { ...s.chess, castling: { ...s.chess.castling }, repetition: { ...s.chess.repetition } },
    go: s.go && { ...s.go, seen: [...s.go.seen] },
  };
}

// ---------------------------------------------------------------- 照会

/** 次のルール。使ったルールには戻れないので、3つめのルールでは null（第8.3節） */
export function nextMode(s: Pick<GameState, 'mode' | 'modes'>): Mode | null {
  const next = NEXT_MODE[s.mode];
  return s.modes.includes(next) ? null : next;
}

/** color がルールチェンジをまだ使えるか。1人1回で、次のルールが残っていること（第8.1節） */
export function hasChange(s: GameState, color: Color = s.turn): boolean {
  return !s.result && nextMode(s) !== null && !s.log.some((e) => e.change && e.color === color);
}

/** 2番目のルールで、変える期限の手まであと何手か。1なら、これから指す手（変えるか決めているときは、いま指した手）が期限の手。期限のないときは null（第8.1節） */
export function changeDeadline(s: GameState): number | null {
  if (s.edition || s.result || s.modes.length !== 2 || nextMode(s) === null) return null;
  const played = s.log.length - 1 - s.log.findLastIndex((e) => e.change) - (s.stage === 'change' ? 1 : 0);
  return Math.max(1, LEGACY_CHANGE_BY - played);
}

export const komiFor = (s: Pick<GameState, 'edition'>) => trialSettings(s.edition)?.komi ?? KOMI;

/** 最後の変更からの着手数。宣言自体では進まない。 */
export const phasePly = (s: GameState) => s.log.length - 1 - s.log.findLastIndex((e) => e.change);

/** 相手の変更直後、着手前の予告と着手直後の宣言を同じ1手として扱う。 */
export function immediateReply(s: GameState, settings = trialSettings(s.edition)): boolean {
  if (!settings?.counter || s.result || s.modes.length !== 2) return false;
  if (settings.counter === 1 && s.mode !== 'reversi') return false;
  return phasePly(s) === (s.stage === 'change' ? 1 : 0);
}

/** 駒数は取り・反転の処理が済んだ、変更を宣言する直前の盤で数える。 */
export function evenReply(s: GameState, settings = trialSettings(s.edition)): boolean {
  return !!settings?.evenFrom && s.stage === 'change' && !s.result && s.modes.length === 2 &&
    hasChange(s) && phasePly(s) >= settings.evenFrom &&
    countOnBoard(s.board, s.turn) <= countOnBoard(s.board, opposite(s.turn));
}

/** 置いた駒、パス、直前の相手の手は含めず、今回反転した1枚だけを数える。 */
export function singleReply(s: GameState, settings = trialSettings(s.edition)): boolean {
  if (!settings?.singleFrom || s.mode !== 'reversi' || s.modes.length !== 2 ||
    s.stage !== 'change' || !hasChange(s) || phasePly(s) < settings.singleFrom) return false;
  const m = s.log.at(-1);
  return m?.mode === 'reversi' && !m.change && m.color === s.turn && m.flipped.length === 1;
}

function earlyReply(s: GameState, settings = trialSettings(s.edition)): boolean {
  return immediateReply(s, settings) || evenReply(s, settings) || singleReply(s, settings);
}

/** 2番目のチェスが始まった時点の王手は含めない。見送りで失効する。 */
export function checkReply(s: GameState, settings = trialSettings(s.edition)): boolean {
  if (!settings?.checkReply || s.mode !== 'chess' || s.modes.length !== 2 || !hasChange(s)) return false;
  if (s.stage === 'move') return phasePly(s) > 0 && isInCheck(s.board, s.turn);
  return s.stage === 'change' && s.log.at(-1)?.answeredCheck === true;
}

/** 手数の制限だけを見る。早期解禁はその手または同じルールの返し手に限る。 */
export function opensIn(s: GameState, settings = trialSettings(s.edition)): number {
  if (!s.edition || !settings || s.result || s.modes.length > 2) return 0;
  if (earlyReply(s, settings) || checkReply(s, settings)) return 0;
  if (settings.earlyFlip > 0) {
    const took = (e?: LogEntry) => e && !e.change && e.mode === s.mode &&
      (s.mode === 'reversi' ? e.flipped.length >= settings.earlyFlip : e.captured.length > 0);
    if (settings.earlyResponse !== 1 && s.stage === 'change' && took(s.log.at(-1))) return 0;
    if (settings.earlyResponse && took(s.log.at(s.stage === 'change' ? -2 : -1))) return 0;
  }
  const from = s.modes.length === 1 ? settings.firstFrom : settings.secondFrom;
  return Math.max(0, from - phasePly(s));
}

/** 0 なら早期解禁なし。正なら必要な反転数または取り数。 */
export function earlyCount(s: GameState): number {
  const rule = trialSettings(s.edition);
  return rule && rule.earlyResponse!==1 && rule.earlyFlip && opensIn(s)>1 ? (s.mode === 'reversi' ? rule.earlyFlip : 1) : 0;
}

/** 手番の人が、この手といっしょにルールを変えなければならないか。変えられない形なら、そのまま続ける（第8.1節） */
export function mustChange(s: GameState): boolean {
  const left = changeDeadline(s);
  return left !== null && left <= 1 && hasChange(s);
}

/** チェス移行条件: 盤上に白キングちょうど1個・黒キングちょうど1個（元の所有者は問わない） */
export function chessEntryReady(board: Board): boolean {
  return countOnBoard(board, 'W', 'K') === 1 && countOnBoard(board, 'B', 'K') === 1;
}

export interface ChangeOption {
  mode: Mode;
  available: boolean;
  reason?: string;
}

/** by がこの盤のまま、次のルールに変えられるか（盤の条件のみ。権利は hasChange で見る）。次のルールがなければ null */
export function changeOption(s: GameState, by: Color = s.turn): ChangeOption | null {
  const mode = nextMode(s);
  if (!mode) return null;
  const reason = blockedChange(s, mode, by);
  return reason === null ? { mode, available: true } : { mode, available: false, reason };
}

/** 変えられない理由。変えたとたんに終わる変更はできない（第7.3・8.4節） */
function blockedChange(s: GameState, mode: Mode, by: Color): string | null {
  const next = opposite(by);
  const rule = trialSettings(s.edition);
  if (opensIn(s) > 0) return 'まだルールを変えられる手数に達していません';
  if (mode === 'reversi') {
    const spots = (c: Color) => reversiLegalPoints(s.board, c).length;
    const entry = rule?.reversiPoints ?? LEGACY_REVERSI_ENTRY;
    if (spots(next) < entry || spots(by) < entry) {
      return `2人とも${entry}か所以上置ける形でないと、リバーシに変えられません`;
    }
  }
  if (mode === 'chess' && rule) {
    const needed = earlyReply(s, rule) ? 1 : rule.chessMinimum;
    if (!succession(s.board, by, needed, rule.bothSafe, next, rule.natural)) {
      if (countOnBoard(s.board, 'B') < needed || countOnBoard(s.board, 'W') < needed)
        return rule.natural ? `王を継ぐには、白と黒それぞれ${needed}個以上の駒が必要です`
          : `チェスに変えるには、白と黒それぞれ${needed}個以上の駒が必要です`;
      return 'チェスを始められるキングの組み合わせがありません';
    }
  } else if (mode === 'chess') {
    if (!chessEntryReady(s.board)) return '白と黒のキングが盤に1個ずつないと、チェスに変えられません';
    if (isInCheck(s.board, by)) return 'チェスに変えると、すぐにキングを取られます';
    if (evaluateChess(s.board, next, chessStart(s.board, false))) return 'チェスに変えると、その場で終わってしまいます';
  }
  if (rule?.counter && s.modes.length === 1 && rule.counter !== 4 &&
      (rule.counter === 3 || mode === 'reversi')) {
    // 次の1手で相手が実際に再変更できるかを検査。2番目の手なので再帰しない。
    // 仮の盤には第1ルールの着手履歴を付けず、宣言する側を明示する。
    const t = enter(s, mode, by, false);
    if (!legalMoves(t).some((m) => applyMove(t, m).stage === 'change'))
      return '相手が次の1手で切り返せる形を残してください';
  }
  return null;
}

/** キング配置義務（第7.1節）: キング未配置かつ盤上の自色ポーンが8個以上 */
export function mustPlaceKing(s: GameState, color: Color = s.turn): boolean {
  return s.mode !== 'chess' && !s.kingPlaced[color] && countOnBoard(s.board, color, 'P') >= KING_AFTER;
}

/** 手元に残っている数。ポーンは無限 */
export const remaining = (s: GameState, color: Color, kind: Kind): number => (kind === 'P' ? Infinity : s.reserves[color][kind]);

function placeableKinds(s: GameState, color: Color): Kind[] {
  return mustPlaceKing(s, color) ? ['K'] : KINDS.filter((k) => remaining(s, color, k) > 0);
}

/** 囲碁・リバーシで今置ける駒種 */
export function allowedKinds(s: GameState): Kind[] {
  if (s.stage !== 'move' || s.mode === 'chess') return [];
  return placeableKinds(s, s.turn);
}

/** 囲碁・リバーシで合法に置ける点（駒種によらない） */
export function placementTargets(s: GameState): Square[] {
  if (s.stage !== 'move' || s.mode === 'chess' || allowedKinds(s).length === 0) return [];
  return s.mode === 'go' ? goLegalPoints(s.board, s.turn, s.go!.seen) : reversiLegalPoints(s.board, s.turn);
}

/** 囲碁はいつでもパスできる。リバーシは置けないときだけ */
export function canPass(s: GameState): boolean {
  if (s.stage !== 'move' || s.mode === 'chess') return false;
  return s.mode === 'go' || placementTargets(s).length === 0;
}

export function chessMoves(s: GameState): ChessMove[] {
  if (s.stage !== 'move' || s.mode !== 'chess') return [];
  return legalChessMoves(s.board, s.turn, s.chess!);
}

export function inCheck(s: GameState, color: Color = s.turn): boolean {
  return s.mode === 'chess' && isInCheck(s.board, color);
}

/** 現在の手番の全合法手（テスト・AI用） */
export function legalMoves(s: GameState): Move[] {
  if (s.stage !== 'move') return [];
  if (s.mode === 'chess') {
    return chessMoves(s).map((m) =>
      m.promotion ? { type: 'move', from: m.from, to: m.to, promotion: m.promotion } : { type: 'move', from: m.from, to: m.to },
    );
  }
  const out: Move[] = [];
  const kinds = allowedKinds(s);
  for (const at of placementTargets(s)) for (const kind of kinds) out.push({ type: 'place', at, kind });
  if (canPass(s)) out.push({ type: 'pass' });
  return out;
}

// ---------------------------------------------------------------- 着手

/**
 * 現在モードで一手（パス含む）を指す（第8.2節 手順1〜3）。
 * 終局したら stage='over'。未終局で着手者がルールを変えられるなら stage='change'（手番は着手者のまま）。
 * それ以外は手番が相手に移る。
 */
export function applyMove(s: GameState, move: Move): GameState {
  if (s.stage === 'over') throw new RuleError('gameOver', '対局は終了しています');
  if (s.stage !== 'move') throw new RuleError('wrongStage', 'ルールチェンジの判断待ちです');
  const ns = cloneState(s);
  const mover = s.turn;
  const entry: LogEntry = {
    ply: s.log.length + 1,
    color: mover,
    mode: s.mode,
    move,
    text: '',
    squares: [],
    captured: [],
    flipped: [],
  };
  if (s.mode === 'chess') {
    playChess(ns, move, entry);
    if (!ns.result && checkReply(s)) entry.answeredCheck = true;
  }
  else if (s.mode === 'go') playGo(ns, move, entry);
  else playReversi(ns, move, entry);
  ns.log = [...s.log, entry];

  if (ns.result) {
    ns.stage = 'over';
    return ns;
  }
  ns.stage = 'change';
  if (!hasChange(ns) || !changeOption(ns)?.available) {
    ns.turn = opposite(mover);
    ns.stage = 'move';
  }
  return ns;
}

/** 着手を試し、非合法なら null を返す（UIのプレビュー用） */
export function previewMove(s: GameState, move: Move): GameState | null {
  try {
    return applyMove(s, move);
  } catch (e) {
    if (e instanceof RuleError) return null;
    throw e;
  }
}

function chessNotation(piece: Piece, m: ChessMove, capture: boolean): string {
  if (m.castle) return m.castle === 'K' ? 'O-O' : 'O-O-O';
  const letter = piece.kind === 'P' ? '' : piece.kind;
  return `${letter}${squareName(m.from)}${capture ? 'x' : '-'}${squareName(m.to)}${m.promotion ? '=' + m.promotion : ''}`;
}

function playChess(ns: GameState, move: Move, entry: LogEntry): void {
  if (move.type !== 'move') {
    throw new RuleError('illegalMove', 'チェスでは駒を動かしてください（パスはありません）');
  }
  const mover = ns.turn;
  const candidates = legalChessMoves(ns.board, mover, ns.chess!, move);
  if (candidates.length === 0) throw new RuleError('illegalMove', 'その手は指せません');
  let m: ChessMove | undefined = candidates[0];
  if (candidates.some((c) => c.promotion)) {
    if (!move.promotion) throw new RuleError('promotionRequired', '昇格する駒を選んでください');
    m = candidates.find((c) => c.promotion === move.promotion);
    if (!m) throw new RuleError('illegalMove', 'その昇格はできません');
  }
  const piece = ns.board[m!.from]!;
  const applied = applyChessMove(ns.board, m!);
  ns.board = applied.board;
  if (applied.captured) {
    ns.removed.push(applied.captured.piece.id);
    entry.captured.push(applied.captured.square);
  }
  const cs = nextChessState(ns.chess!, m!, piece, !!applied.captured);
  const toMove = opposite(mover);
  const key = chessPositionKey(ns.board, toMove, cs);
  cs.repetition[key] = (cs.repetition[key] ?? 0) + 1;
  ns.chess = cs;
  entry.squares = [m!.from, m!.to];
  entry.text = chessNotation(piece, m!, !!applied.captured);

  if (applied.captured?.piece.kind === 'K') {
    ns.result = { winner: mover, reason: 'kingCapture', mode: 'chess' };
    return;
  }
  ns.result = evaluateChess(ns.board, toMove, cs, key);
}

/** チェスの終局判定（toMove が次に指す側）。終局優先・ルールチェンジによる救済なし。 */
function evaluateChess(board: Board, toMove: Color, cs: ChessState, key = ''): GameResult | null {
  if (!hasChessMove(board, toMove, cs)) {
    return isInCheck(board, toMove)
      ? { winner: opposite(toMove), reason: 'checkmate', mode: 'chess' }
      : { winner: null, reason: 'stalemate', mode: 'chess' };
  }
  if ((cs.repetition[key] ?? 0) >= 3) return { winner: null, reason: 'threefold', mode: 'chess' };
  if (cs.halfmoveClock >= 100) return { winner: null, reason: 'fiftyMove', mode: 'chess' };
  if (insufficientMaterial(board)) return { winner: null, reason: 'insufficientMaterial', mode: 'chess' };
  return null;
}

function takeFromReserve(ns: GameState, kind: Kind): Piece {
  const color = ns.turn;
  if (remaining(ns, color, kind) <= 0) throw new RuleError('noReserve', 'その駒は手元に残っていません');
  if (mustPlaceKing(ns) && kind !== 'K') {
    throw new RuleError('kingRequired', `自分のポーンが盤上に${KING_AFTER}個以上あるので、キングを置いてください`);
  }
  return { id: ns.nextId, color, kind };
}

function commitPlacement(ns: GameState, piece: Piece): void {
  ns.nextId++;
  if (piece.kind !== 'P') ns.reserves[piece.color][piece.kind]--;
  if (piece.kind === 'K') ns.kingPlaced[piece.color] = true;
}

function playGo(ns: GameState, move: Move, entry: LogEntry): void {
  const go = ns.go!;
  if (move.type === 'pass') {
    go.passes++;
    entry.text = 'パス';
    if (go.passes >= 2) ns.result = goResult(ns.board, komiFor(ns));
    return;
  }
  if (move.type !== 'place') throw new RuleError('illegalMove', '囲碁では石を置くかパスしてください');
  const piece = takeFromReserve(ns, move.kind);
  const placed = goPlace(ns.board, move.at, piece);
  if (!placed) throw new RuleError('illegalMove', 'そこには置けません（空点でない、または自殺手）');
  const key = colorKey(placed.board);
  if (go.seen.includes(key)) throw new RuleError('repetition', '同じ局面の繰り返し（コウ）になるため置けません');
  commitPlacement(ns, piece);
  ns.board = placed.board;
  for (const c of placed.captured) {
    ns.removed.push(c.piece.id);
    entry.captured.push(c.square);
  }
  go.passes = 0;
  go.seen.push(key);
  entry.squares = [move.at];
  entry.text = `${move.kind}@${squareName(move.at)}`;
}

function playReversi(ns: GameState, move: Move, entry: LogEntry): void {
  if (move.type === 'pass') {
    if (!canPass(ns)) throw new RuleError('passNotAllowed', '置ける場所があるのでパスできません');
    entry.text = 'パス';
    ns.result = evaluateReversi(ns);
    return;
  }
  if (move.type !== 'place') throw new RuleError('illegalMove', 'リバーシでは駒を置くかパスしてください');
  const piece = takeFromReserve(ns, move.kind);
  const flips = reversiFlips(ns.board, move.at, piece.color);
  if (flips.length === 0) throw new RuleError('illegalMove', 'そこには置けません（相手の駒を挟めません）');
  commitPlacement(ns, piece);
  ns.board[move.at] = piece;
  for (const f of flips) ns.board[f] = { ...ns.board[f]!, color: piece.color };
  entry.squares = [move.at];
  entry.flipped = flips;
  entry.text = `${move.kind}@${squareName(move.at)}`;
  ns.result = evaluateReversi(ns);
}

/** どちらも置けなくなった時点で終局（第5章）。ルールチェンジより先に判定する */
function evaluateReversi(s: GameState): GameResult | null {
  const canPlace = (c: Color) => reversiLegalPoints(s.board, c).length > 0;
  if (canPlace('W') || canPlace('B')) return null;
  const score = { W: countOnBoard(s.board, 'W'), B: countOnBoard(s.board, 'B') };
  const winner = score.W === score.B ? null : score.W > score.B ? 'W' : 'B';
  return { winner, reason: 'reversiCount', mode: 'reversi', score };
}

// ---------------------------------------------------------------- ルールチェンジ

/** 変更を宣言する（第8.2節 手順4〜6）。宣言者の相手が新モードの最初の手番を持つ。 */
export function declareChange(s: GameState, mode: Mode): GameState {
  if (s.stage === 'over') throw new RuleError('gameOver', '終局後はルールチェンジできません');
  if (s.stage !== 'change') {
    throw new RuleError('wrongStage', 'ルールチェンジは、使えるときに自分の合法手（パス含む）の直後にだけ宣言できます');
  }
  const option = changeOption(s);
  if (option?.mode !== mode) throw new RuleError('changeNotAllowed', '変えられるのは、チェス→囲碁→リバーシ→チェスの順だけです');
  if (!option.available) throw new RuleError('changeNotAllowed', option.reason!);
  return switchMode(s, mode);
}

/** 直前の着手者がルールを変えたことにする。変えてよいかは調べない（前の版のルールで指した棋譜の再生にも使う） */
export function switchMode(s: GameState, mode: Mode): GameState {
  return enter(s, mode, s.log.at(-1)!.color, true);
}

/** 2回目の変更を使う研究局面だけ。宣言できなければ王を替えるだけの操作もできない。 */
export function tryQuietChange(s: GameState): GameState | null {
  if (s.edition !== GUARD_STUDY_ID || s.modes.length !== 2 || s.mode !== 'reversi' ||
    s.stage !== 'change' || s.result || !changeOption(s)?.available) return null;
  const rule = trialSettings(s.edition)!;
  const other = quietSuccessor(s.board, s.turn, earlyReply(s, rule) ? 1 : rule.chessMinimum);
  return other && enter(s, 'chess', s.turn, true, other);
}

function enter(s: GameState, mode: Mode, by: Color, record: boolean,
  chosen?: NonNullable<ReturnType<typeof succession>>): GameState {
  const ns = cloneState(s);
  ns.mode = mode;
  ns.modes.push(mode);

  let removed: Square[] = [];
  let crown: NonNullable<LogEntry['change']>['crown'];
  const rule = trialSettings(s.edition);
  if (mode === 'chess' && rule) {
    const needed = earlyReply(s, rule) ? 1 : rule.chessMinimum;
    const pair = chosen ?? succession(ns.board, by, needed, rule.bothSafe, opposite(by), rule.natural);
    if (!pair) throw new RuleError('changeNotAllowed', 'チェスを始められるキングの組み合わせがありません');
    ns.board = pair.board;
    for (const color of ['W', 'B'] as const) {
      ns.kingPlaced[color] = true;
      ns.reserves[color].K = 0;
    }
    crown = { kings: pair.kings, retired: pair.retired, crowned: pair.crowned, ...(chosen && { alternate: true as const }) };
  }
  if (mode === 'go') {
    // 同一の元盤面から呼吸点0の全集団を抽出し、同時に除去（第9.1節）
    removed = zeroLibertyStones(ns.board);
    for (const r of removed) {
      ns.removed.push(ns.board[r]!.id);
      ns.board[r] = null;
    }
  }
  ns.turn = opposite(by);
  ns.stage = 'move';
  initModeState(ns, false);
  ns.log = record
    ? [...s.log.slice(0, -1), { ...s.log.at(-1)!, change: { to: mode, removed, ...(crown && { crown }) } }]
    : [];

  if (mode === 'chess') {
    ns.result = evaluateChess(ns.board, ns.turn, ns.chess!);
    if (ns.result) ns.stage = 'over';
  }
  return ns;
}

/** ルールを変えずに、相手に手番を渡す */
export function declineChange(s: GameState): GameState {
  if (s.stage !== 'change') throw new RuleError('wrongStage', 'ルールチェンジの判断待ちではありません');
  if (mustChange(s)) throw new RuleError('changeRequired', `2番目のルールは、${LEGACY_CHANGE_BY}手目までに変えなければなりません`);
  return { ...s, turn: opposite(s.turn), stage: 'move' };
}

/** 研究対局の追加選択。対象外の対戦・局面では常に拒否する。 */
export function playQuietKing(s: GameState, move: Move): GameState {
  const next = tryQuietChange(applyMove(s, move));
  if (!next) throw new RuleError('changeNotAllowed', '次の王は選べません');
  return next;
}

/** 一手と、その直後のルールチェンジをまとめて処理する。変える期限の手では、change がなくても変える。 */
export function playTurn(s: GameState, move: Move, change?: Mode): GameState {
  const ns = applyMove(s, move);
  if (change !== undefined) return declareChange(ns, change);
  if (ns.stage !== 'change') return ns;
  return mustChange(ns) ? declareChange(ns, nextMode(ns)!) : declineChange(ns);
}

export function resign(s: GameState, color: Color): GameState {
  if (s.stage === 'over') throw new RuleError('gameOver', '対局は終了しています');
  return { ...s, stage: 'over', result: { winner: opposite(color), reason: 'resign', mode: s.mode } };
}

/** 時間切れ負け。時計そのものは扱わない（対局サーバーが判定して呼ぶ） */
export function loseOnTime(s: GameState, color: Color): GameState {
  if (s.stage === 'over') throw new RuleError('gameOver', '対局は終了しています');
  return { ...s, stage: 'over', result: { winner: opposite(color), reason: 'timeout', mode: s.mode } };
}

/** 両者の合意で引き分けにする（オンライン対局の申し込み） */
export function agreeDraw(s: GameState): GameState {
  if (s.stage === 'over') throw new RuleError('gameOver', '対局は終了しています');
  return { ...s, stage: 'over', result: { winner: null, reason: 'agreement', mode: s.mode } };
}
