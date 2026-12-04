// 対局の記録。この端末に保存する（サーバーができたらそちらへ移す）
import { useEffect, useRef } from 'react';
import type { Color, GameResult, GameState, Mode } from '@three-rules/engine';
import { applyMove, declineChange, newGame, switchMode } from '@three-rules/engine';
import type { TimeControl, Turn } from '@three-rules/protocol';
import { TIME_CONTROLS } from '@three-rules/protocol';
import type { Profile } from './profile';

export interface GameRecord {
  /** 終局した時刻（ミリ秒） */
  at: number;
  time: string;
  modes: Mode[];
  turns: Turn[];
  me: Color;
  players: Record<Color, Profile>;
  result: GameResult;
}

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

export const timeLabel = (tc: TimeControl): string => {
  const t = TIME_CONTROLS.find((x) => x.tc.base === tc.base && x.tc.inc === tc.inc && x.tc.byo === tc.byo);
  return t ? `${t.main} ${t.sub}` : '';
};

/** 終局したら一度だけ記録する */
export function useSaveRecord(state: GameState, me: Color, players: Record<Color, Profile>, tc: TimeControl) {
  const done = useRef(state.result !== null);
  useEffect(() => {
    if (!state.result || done.current) return;
    done.current = true;
    if (state.log.length === 0) return;
    const record: GameRecord = {
      at: Date.now(),
      time: timeLabel(tc),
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
  }, [state, me, players, tc]);
}

export type Outcome = 'win' | 'loss' | 'draw';
export const outcomeOf = (r: GameRecord): Outcome => (!r.result.winner ? 'draw' : r.result.winner === r.me ? 'win' : 'loss');

export interface Tally {
  win: number;
  loss: number;
  draw: number;
  /** 引き分けを除いた勝率（%）。決着した対局がなければ null */
  rate: number | null;
}
export function tally(records: readonly GameRecord[]): Tally {
  const t = { win: 0, loss: 0, draw: 0 };
  for (const r of records) t[outcomeOf(r)]++;
  const decided = t.win + t.loss;
  return { ...t, rate: decided ? Math.round((t.win / decided) * 100) : null };
}

/** 初手から順の全局面。今のルールでは指せない手があれば、その手前まで */
export function replay(r: GameRecord): GameState[] {
  const states = [newGame(r.modes[0]!)];
  try {
    for (const t of r.turns) {
      const s = applyMove(states.at(-1)!, t.move);
      // ルールチェンジの条件は版によって違うので、記録のとおりに変える
      states.push(t.change ? switchMode(s, t.change) : s.stage === 'change' ? declineChange(s) : s);
    }
  } catch {
    // 途中までの棋譜を見せる
  }
  return states;
}
