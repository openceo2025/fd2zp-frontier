// 終わった対局。オンライン対戦はサーバーに、この端末だけで指したものはこの端末に残る。
import { useEffect, useRef } from 'react';
import type { Color, GameState } from '@three-rules/engine';
import { applyMove, gameForReplay, opposite, switchMode } from '@three-rules/engine';
import type { GameRecord, Outcome, Profile } from '@three-rules/protocol';

const KEY = 'three-rules.records';
const KEEP = 200;

export function loadRecords(): GameRecord[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? (v as GameRecord[]) : [];
  } catch {
    return [];
  }
}

/** 終局したら一度だけ、この端末に記録する */
export function useSaveRecord(state: GameState, players: Record<Color, Profile>, me: Color, enabled = true) {
  const done = useRef(state.result !== null);
  useEffect(() => {
    if (!enabled || !state.result || done.current) return;
    done.current = true;
    if (state.log.length === 0) return;
    const record: GameRecord = {
      at: Date.now(),
      ...(state.edition && { edition: state.edition }),
      modes: state.modes,
      turns: state.log.map((e) => (e.change ? { move: e.move, change: e.change.to } : { move: e.move })),
      me,
      players,
      result: state.result,
    };
    try {
      localStorage.setItem(KEY, JSON.stringify([record, ...loadRecords()].slice(0, KEEP)));
    } catch {
      // 保存できない環境では記録が残らないだけ
    }
  }, [state, players, enabled]);
}

export const outcomeOf = (r: GameRecord): Outcome => (!r.result.winner ? 'draw' : r.result.winner === r.me ? 'win' : 'loss');

/** 引き分けを除いた勝率。決着した対局がなければ「−」 */
export function winRate(t: Record<Outcome, number>): string {
  const decided = t.win + t.loss;
  return decided ? `${Math.round((t.win / decided) * 100)}%` : '−';
}

/** 初手から順の全局面。今のルールでは指せない手があれば、その手前まで */
export function replay(r: GameRecord): GameState[] {
  const states = [gameForReplay(r.modes[0]!, r.edition)];
  try {
    for (const t of r.turns) {
      const s = applyMove(states.at(-1)!, t.move);
      // ルールチェンジの条件は版によって違うので、記録のとおりに変える
      if (t.change) states.push(switchMode(s, t.change));
      else states.push(s.stage === 'change' ? { ...s, turn: opposite(s.turn), stage: 'move' } : s);
    }
  } catch {
    // 途中までの棋譜を見せる
  }
  return states;
}
