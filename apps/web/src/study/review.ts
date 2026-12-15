import {
  applyMove, isEdition, declareChange, declineChange, mustChange, newGame, nextMode,
  type Color, type GameState, type Mode, type Move,
} from '@three-rules/engine';

export interface Fork {
  ply: number;
  actor: Color;
  position: GameState;
  changed: boolean;
}

export interface Review {
  near: Color;
  forks: Fork[];
  actual: GameState[];
}

type Turn = { move: Move; change?: Mode };

/** 終局済みの現行試験版を厳密に再生する。読み替えた旧棋譜や強制変更を反実仮想に混ぜない。 */
export function replayTrial(game: Pick<GameState, 'edition' | 'result' | 'modes'>, near: Color, turns: Turn[]): Review | null {
  if (!isEdition(game.edition) || !game.result || !game.modes.length) return null;
  try {
    const forks: Fork[] = [];
    const actual = [newGame(game.modes[0]!, game.edition)];
    for (const {move, change} of turns) {
      const s = applyMove(actual.at(-1)!, move);
      if (s.stage === 'change' && !mustChange(s)) {
        forks.push({ ply: actual.length, actor: s.turn, position: s, changed: !!change });
      }
      actual.push(change ? declareChange(s, change) : s.stage === 'change' ? declineChange(s) : s);
    }
    if (actual.at(-1)!.mode !== game.result.mode) return null;
    return { near, forks, actual };
  } catch {
    return null;
  }
}

export function review(game: Pick<GameState, 'edition' | 'result' | 'modes'>, near: Color, turns: Turn[]): Review | null {
  const data=replayTrial(game,near,turns);
  return data?.forks.length ? data : null;
}

export function nearest(review: Review, cursor?: number) {
  const indexes = review.forks.map((_, i) => i);
  if (cursor !== undefined) {
    const distance = (i: number) => Math.abs(review.forks[i]!.ply - cursor);
    return indexes.reduce((i, j) => distance(i) <= distance(j) ? i : j);
  }
  const own = indexes.filter(i => review.forks[i]!.actor === review.near);
  return own.find(i => review.forks[i]!.changed) ?? own.at(-1)
    ?? indexes.find(i => review.forks[i]!.changed) ?? 0;
}

export function alternatives(fork: Fork) {
  const s = fork.position;
  return {
    change: [declareChange(s, nextMode(s)!)],
    keep: [declineChange(s)],
  };
}

export type Lines = ReturnType<typeof alternatives>;
export const LIMIT = 5;
type Think = (s: GameState, signal: AbortSignal) => Promise<GameState>;

/** 同じ宣言をした直後を0として数える。駒種や宣言だけ違う場合も見落とさない。 */
export function firstDifference(a: GameState[], b: GameState[]) {
  for (let i = 1; i < Math.min(a.length,b.length); i++) {
    const x = a[i]!.log.at(-1)!, y = b[i]!.log.at(-1)!;
    const m = x.move, n = y.move;
    if (x.change?.to !== y.change?.to || m.type !== n.type) return i;
    if (m.type === 'place' && n.type === 'place' && (m.at !== n.at || m.kind !== n.kind)) return i;
    if (m.type === 'move' && n.type === 'move' &&
        (m.from !== n.from || m.to !== n.to || m.promotion !== n.promotion)) return i;
  }
  return null;
}

/** 同じ読みの強さで交互に1手ずつ進める。終局後の局面を水増ししない。 */
export async function compareLines(fork: Fork, signal: AbortSignal, think: Think,
  notify: (lines: Lines) => void) {
  const lines = alternatives(fork);
  for (let i = 0; i < LIMIT; i++) {
    for (const line of [lines.change, lines.keep]) {
      const s = line.at(-1)!;
      if (s.result) continue;
      signal.throwIfAborted();
      const step = await think(s, signal);
      signal.throwIfAborted();
      line.push(step);
    }
    notify({ change: [...lines.change], keep: [...lines.keep] });
    if (lines.change.at(-1)!.result && lines.keep.at(-1)!.result) break;
  }
  return lines;
}
