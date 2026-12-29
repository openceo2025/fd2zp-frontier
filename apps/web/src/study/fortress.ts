import { declareChange, declineChange, gameForReplay, REPLY_STUDY, type GameState } from '@three-rules/engine';
import record from '../../../../ai/reports/frontier-next/fortress-lines.json';
import { perform } from './read';

export const fortress = record;
export type Option = typeof record.rows[number];
export const edition = REPLY_STUDY[0];

export function opening() {
  const frames = [gameForReplay('go',edition)];
  let s = frames[0]!;
  for (const m of record.opening) {
    s = perform(s,m);
    if (s.stage !== 'change') frames.push(s);
  }
  if (frames.length !== 27 || s.mode !== 'reversi' || s.turn !== 'B') throw Error('Invalid study position');
  return frames;
}

/** 保留後の一本道は白の勝ちを示す例。切り返しの続きは探索量ごとの実戦譜。 */
export function replay(s: GameState, row: Option, depth: number | null) {
  const next = perform(s,row.token);
  const first = depth === null ? declineChange(next) : declareChange(next,'chess');
  const frames = [first];
  const path = depth === null ? row.stay : row.play[depth]!.path;
  for (const m of path) frames.push(perform(frames.at(-1)!,m));
  const result = frames.at(-1)!.result;
  if (!result || (result.winner ?? 'D') !== (depth === null ? 'W' : row.play[depth]!.end)) {
    throw Error('Study outcome mismatch');
  }
  return frames;
}
