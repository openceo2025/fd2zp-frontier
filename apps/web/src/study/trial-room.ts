import { ANSWER15_ID, BETA1_ID, GUARD_STUDY_ID, newGame, type Mode } from '@three-rules/engine';
import { kingCases } from './choose-king';
import { perform } from './read';

export const variants = { twin: GUARD_STUDY_ID, answer: ANSWER15_ID, beta: BETA1_ID } as const;
export type Variant = keyof typeof variants;
export const plans = ['twin','answer','beta'] as const;

function king(index: number) {
  const row = kingCases[index]!;
  return [...row.prefix, ...row.moves.slice(0,-1)];
}

const rc4 = [32922,33106,32778,32841,33107];

// 問題番号は1から。後で足す場合も既存のリンクは変えない。
// 中盤の2局面は応答15の確認戦 trial64/0-0-000 の行2264・1044（0始まり）。
interface Exercise {
  start: Mode;
  moves: number[];
  recommended: Variant;
  only?: Variant;
}
export const positions: Exercise[] = [
  { start:'go', moves:[], recommended:'twin' },
  { start:'go', moves:king(0), recommended:'twin', only:'twin' },
  { start:'reversi', moves:rc4.slice(0,1), recommended:'answer' },
  { start:'reversi', moves:rc4, recommended:'answer' },
  { start:'go', moves:[32838,32894,32944,33129,33137,33130,33138,33139,33064,32992,33121,49153,32967,49156,33048,32824,33145,33040], recommended:'answer' },
  { start:'reversi', moves:[32922,33106,32915,32866,33130,32818,33057,32916,32781,32936,33082,33073,32849,49154,2209,1812], recommended:'answer', only:'answer' },
  { start:'go', moves:king(3), recommended:'twin', only:'twin' },
  { start:'reversi', moves:rc4.slice(0,3), recommended:'answer' },
  // 両隅の王。ai/browser/corner-tree.mjs で全応手を検査した出題用の局面。
  { start:'go', moves:[32775,32768,32850,32853,33100,33093,33102,33096,33104,33097,33108,33099,49153,33120,49153,33101,49153,33121,49153,33110,49156,33094,33092], recommended:'twin', only:'twin' },
];

export function trialStart(index: number, variant: Variant, start: Mode) {
  const p = positions[index];
  if (!p || (p.only && p.only !== variant)) throw Error('Unsupported practice position');
  const state = p.moves.reduce(perform,newGame(index===0 ? start : p.start,variants[variant]));
  if (state.stage !== 'move') throw Error('Not a playable position');
  return state;
}
