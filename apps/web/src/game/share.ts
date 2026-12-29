import { OFFICIAL_ID, type Color, type GameState } from '@three-rules/engine';
import { AI_STUDY_LIMIT, type AiStudy, packStudyTurn, TICK_MS, TIME_CONTROLS, type TimeControl } from '@three-rules/protocol';
import type { Challenge } from './lab';
import { isLocalModel } from './portable';

/** 送信するのは1局ごとの確認後のみ。再開対局や途中図での練習は呼び出し側で除外する。 */
export function localStudy(state:GameState, me:Color, ai:Challenge, tc:TimeControl,
  elapsed:readonly number[], interrupted:boolean): AiStudy | undefined {
  if (state.edition !== OFFICIAL_ID || !state.result || !isLocalModel(ai.id) ||
    state.log.length < 2 || state.log.length > AI_STUDY_LIMIT || state.result.reason === 'agreement') return;
  const time = TIME_CONTROLS.findIndex(x => tc.base === x.tc.base && tc.byo === x.tc.byo && tc.inc === x.tc.inc);
  if (time === -1) return;
  const ticks = (i:number) => Math.round((elapsed[i] ?? 0)/TICK_MS);
  const line = state.log.map((e,i) => packStudyTurn({move:e.move, change:e.change?.to,ticks:ticks(i)})).join('');
  const reason = state.result.reason;
  const ending = reason === 'resign' || reason === 'timeout' ? reason : 'board';
  return {
    edition:OFFICIAL_ID, start:state.modes[0]!, me, model:ai.id, sims:ai.sims, time, interrupted,
    line, ending, tail:ending === 'board' ? 0 : ticks(state.log.length),
  };
}
