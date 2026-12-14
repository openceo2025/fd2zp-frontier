// 対戦相手になるCPU。この端末の中だけで考える。
// どのルールも同じように数手先まで読み、そこでの形勢の見方だけをルールごとに変える。

import type { GameState, Kind, Mode, Move, Square } from '@three-rules/engine';
import {
  komiFor,
  MODES,
  allowedKinds,
  applyMove,
  canPass,
  chessMoves,
  fileOf,
  goArea,
  hasChange,
  mustChange,
  neighbors4,
  nextMode,
  placementTargets,
  rankOf,
  switchMode,
} from '@three-rules/engine';
import type { Turn } from '@three-rules/protocol';

/** CPUの強さ。やさしいは浅く読んで、ときどき良くない手も指す。つよいは深く、長く読む */
export const CPU_LEVELS = ['easy', 'normal', 'hard'] as const;
export type CpuLevel = (typeof CPU_LEVELS)[number];
const LEVEL_KEY = 'three-rules.cpu';
export function loadCpuLevel(): CpuLevel {
  try {
    const v = localStorage.getItem(LEVEL_KEY);
    return CPU_LEVELS.find((l) => l === v) ?? 'normal';
  } catch {
    return 'normal';
  }
}
export function saveCpuLevel(level: CpuLevel): void {
  try {
    localStorage.setItem(LEVEL_KEY, level);
  } catch {
    // 開いているあいだだけ
  }
}

interface Strength {
  /** 読む手数 */
  depth: Record<Mode, number>;
  /** 考える時間の上限（ミリ秒）。遅い端末では、有望な手だけを読む */
  limit: number;
  /** 手の良し悪しに混ぜる揺らぎ。大きいほど、良くない手も選ぶ */
  noise: number;
}
const STRENGTH: Record<CpuLevel, Strength> = {
  easy: { depth: { chess: 1, go: 1, reversi: 1 }, limit: 150, noise: 0.6 },
  normal: { depth: { chess: 2, go: 2, reversi: 3 }, limit: 300, noise: 0.03 },
  hard: { depth: { chess: 3, go: 2, reversi: 4 }, limit: 900, noise: 0.01 },
};
/** チェスは、駒の取り合いをさらに EXCHANGE 手まで読む */
const EXCHANGE = 5;
/** ルールチェンジは1回しか使えないので、形勢がこれだけ良くなるときに使う。時期を読まれないように、手ごとに変える */
const worth = () => 0.2 + Math.random() * 0.8;

const squares = Array.from({ length: 64 }, (_, s) => s);
const NEAR = squares.map(neighbors4);
/** 盤の端からの近さ。端が0、中央が3 */
const CENTER = squares.map((s) => 3.5 - Math.max(Math.abs(fileOf(s) - 3.5), Math.abs(rankOf(s) - 3.5)));

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

// ------------------------------------------------ 形勢（白から見た点）

const VALUE: Record<Kind, number> = { K: 0, Q: 9, R: 5, B: 3, N: 3, P: 1 };
const CENTER_VALUE: Record<Kind, number> = { K: -0.2, Q: 0, R: 0, B: 0.1, N: 0.15, P: 0.1 };

function chessScore({ board }: GameState): number {
  let sum = 0;
  const king = { W: 0, B: 0 };
  const army = { W: 0, B: 0 };
  for (const s of squares) {
    const p = board[s];
    if (!p) continue;
    if (p.kind === 'K') king[p.color] = s;
    else army[p.color]++;
    let value = VALUE[p.kind] + CENTER_VALUE[p.kind] * CENTER[s]!;
    if (p.kind === 'P') value += 0.05 * (p.color === 'W' ? rankOf(s) : 7 - rankOf(s));
    sum += p.color === 'W' ? value : -value;
  }
  // キングだけになった相手は、自分のキングも近づけて、端に追いつめる
  if (!army.W !== !army.B) {
    const lone = army.W ? 'B' : 'W';
    const gap = Math.hypot(fileOf(king.W) - fileOf(king.B), rankOf(king.W) - rankOf(king.B));
    const chase = 5 - CENTER[king[lone]]! - gap / 3;
    sum += lone === 'B' ? chase : -chase;
  }
  return sum / 6;
}

/** 隅は取り返されない。隅のとなりは、相手に隅を渡しやすい */
const REVERSI_VALUE = [
  [10, -3, 2, 1],
  [-3, -5, 0, 0],
  [2, 0, 1, 0],
  [1, 0, 0, 0],
];

function reversiScore({ board }: GameState): number {
  let place = 0;
  let count = 0;
  let empty = 0;
  for (const s of squares) {
    const p = board[s];
    if (!p) {
      empty++;
      continue;
    }
    const sign = p.color === 'W' ? 1 : -1;
    const [f, r] = [fileOf(s), rankOf(s)];
    place += sign * REVERSI_VALUE[Math.min(f, 7 - f)]![Math.min(r, 7 - r)]!;
    count += sign;
  }
  // はじめは場所、終わりが近づくほど石の数を見る
  return (place * empty + count * (64 - empty)) / 64 / 8;
}

/** 石の影響は、1マス離れるごとに弱まる */
const PULL = squares.map((a) => squares.map((b) => 0.4 ** (Math.abs(fileOf(a) - fileOf(b)) + Math.abs(rankOf(a) - rankOf(b)))));

function goScore(state: GameState): number {
  const { board, turn } = state;
  const stones: Square[] = [];
  const empty: Square[] = [];
  for (const s of squares) (board[s] ? stones : empty).push(s);
  // いま囲えている地と、これから囲えそうな地の、あいだをとる
  const area = goArea(board);
  let sum = area.W - area.B;
  // 空いているマスは、影響の強いほうが囲えそうだとみなす
  for (const s of empty) {
    let pull = 0;
    for (const t of stones) pull += board[t]!.color === 'W' ? PULL[s]![t]! : -PULL[s]![t]!;
    sum += Math.max(-1, Math.min(1, pull * 3));
  }
  // 呼吸点の少ない石は、取られるかもしれない分を引く
  const seen = new Set<Square>();
  for (const start of stones) {
    if (seen.has(start)) continue;
    const { color } = board[start]!;
    const group = [start];
    const free = new Set<Square>();
    seen.add(start);
    for (const s of group) {
      for (const n of NEAR[s]!) {
        if (!board[n]) free.add(n);
        else if (board[n]!.color === color && !seen.has(n)) {
          seen.add(n);
          group.push(n);
        }
      }
    }
    const danger = free.size > 1 ? 0.5 / free.size : turn === color ? 0.6 : 2;
    sum += (color === 'W' ? 1 : -1) * group.length * (1 - danger);
  }
  return (sum / 2 + komiFor(state)) / 14;
}

const SCORE = { chess: chessScore, go: goScore, reversi: reversiScore };

/** 手番の人から見た形勢。−1（負け）から 1（勝ち） */
function judge(s: GameState): number {
  const sign = s.turn === 'W' ? 1 : -1;
  if (s.result) return s.result.winner ? (s.result.winner === s.turn ? 1 : -1) : 0;
  return Math.tanh(SCORE[s.mode](s) * sign) * 0.95;
}

// ------------------------------------------------ 読み

/** 有望そうな順に並べた手。置く駒は kind だけにする */
function moves(s: GameState, kind?: Kind): Move[] {
  if (s.mode === 'chess') {
    const gain = (at: Square) => (s.board[at] ? VALUE[s.board[at].kind] + 1 : 0);
    return chessMoves(s)
      .filter((m) => !m.promotion || m.promotion === 'Q')
      .sort((a, b) => gain(b.to) - gain(a.to))
      .map((m) => ({ type: 'move', from: m.from, to: m.to, promotion: m.promotion }));
  }
  const k = kind ?? allowedKinds(s).at(-1)!;
  const list: Move[] = placementTargets(s).map((at) => ({ type: 'place', at, kind: k }));
  if (canPass(s)) list.push({ type: 'pass' });
  return list;
}

/** 読みの中では、もうルールは変わらず、囲碁はパスが続いても終わらないものとする */
const settle = (s: GameState): GameState => ({ ...s, modes: [...MODES], go: s.go && { ...s.go, passes: -9 } });

let until = 0;
/** 直前に調べた手をとがめた手。ほかの手にも効くことが多いので、先に調べる */
let killer = '';

/** 手番の人から見た、depth 手先での形勢 */
function search(s: GameState, depth: number, alpha: number, beta: number): number {
  if (s.result || performance.now() > until) return judge(s);
  let best = -2;
  if (depth <= 0) {
    best = judge(s);
    if (s.mode !== 'chess' || best >= beta || depth <= -EXCHANGE) return best;
    alpha = Math.max(alpha, best);
  }
  const list = moves(s);
  const first = depth > 0 && list.find((m) => JSON.stringify(m) === killer);
  for (const m of first ? [first, ...list] : list) {
    // 取り合いの続きでは、駒を取る手だけを読む
    if (depth <= 0 && (m.type !== 'move' || !s.board[m.to])) break;
    best = Math.max(best, reply(applyMove(s, m), s, depth - 1, alpha, beta));
    alpha = Math.max(alpha, best);
    if (alpha >= beta) {
      if (depth > 0) killer = JSON.stringify(m);
      break;
    }
  }
  return best;
}

/** s から next に進めたときの、s の手番の人から見た形勢。終局したときは手番が移らない */
const reply = (next: GameState, s: GameState, depth: number, alpha: number, beta: number): number =>
  next.turn === s.turn ? judge(next) : -search(next, depth, -beta, -alpha);

/** 次の一手を決める */
export function think(s: GameState, level: CpuLevel = 'normal'): Turn {
  const { depth, limit, noise } = STRENGTH[level];
  until = performance.now() + limit;
  // 囲碁で、パスすれば勝ちのとき
  if (canPass(s) && applyMove(s, { type: 'pass' }).result?.winner === s.turn) return { move: { type: 'pass' } };
  // あとでチェスになるかもしれないうちは、いろいろな駒を置く
  const kinds = allowedKinds(s);
  const kind = kinds.length && !s.modes.includes('chess') ? pick(kinds) : kinds.at(-1);
  const list = moves(s, kind)
    .map((move) => {
      const next = applyMove(settle(s), move);
      return { move, next, rough: reply(next, s, 0, -2, 2) + Math.random() * noise };
    })
    .sort((a, b) => b.rough - a.rough);

  // 遅い端末では、候補を並べただけで時間を使い切ることもある。
  // その場合の予備の手にも、実際の盤で必要になる宣言を付ける。
  const due = mustChange(s);
  const first = list[0]!.move;
  let turn: Turn = due && applyMove(s, first).stage === 'change'
    ? { move: first, change: nextMode(s)! }
    : { move: first };
  let best = -2;
  const consider = (t: Turn, value: number) => {
    if (value <= best || performance.now() > until) return;
    turn = t;
    best = value;
  };
  // 変える期限の手では、変えられる手を指すと必ず変わる
  for (const { move, next } of list) {
    if (performance.now() > until) return turn;
    if (due && applyMove(s, move).stage === 'change') continue;
    // 囲碁では、打っても良くならなければパスする
    consider({ move }, reply(next, s, depth[s.mode] - 1, best, 2) + (move.type === 'pass' ? 0.01 : 0) + Math.random() * noise);
  }
  if (!hasChange(s)) return turn;
  if (!due) {
    const now = applyMove(s, turn.move);
    if (now.result) best = judge(now);
    best += worth();
  }
  for (const { move } of list) {
    if (performance.now() > until) return turn;
    const after = applyMove(s, move);
    const mode = nextMode(s)!;
    if (after.stage === 'change') {
      consider(
        { move, change: mode },
        reply(settle(switchMode(after, mode)), s, depth[mode] - 1, best, 2) + Math.random() * noise,
      );
    }
  }
  return turn;
}
