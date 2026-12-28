import { ANSWER15_ID, ANSWER23_ID, BETA1_ID, CHECK_REPLY_ID, GUARD_STUDY_ID, SIX_ENTRY_ID, applyMove, legalMoves, newGame, playTurn, type GameState, type Mode } from '@three-rules/engine';
import { kingCases } from './choose-king';
import { perform } from './read';

export const variants = { twin: GUARD_STUDY_ID, answer: ANSWER15_ID, later: ANSWER23_ID, check: CHECK_REPLY_ID, six: SIX_ENTRY_ID, beta: BETA1_ID } as const;
export type Variant = keyof typeof variants;
export const plans = ['twin','answer','later','check','six','beta'] as const;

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
  only?: Variant | readonly Variant[];
}
export const positions: Exercise[] = [
  { start:'go', moves:[], recommended:'twin' },
  { start:'go', moves:king(0), recommended:'twin', only:'twin' },
  { start:'reversi', moves:rc4.slice(0,1), recommended:'answer' },
  { start:'reversi', moves:rc4, recommended:'answer' },
  { start:'go', moves:[32838,32894,32944,33129,33137,33130,33138,33139,33064,32992,33121,49153,32967,49156,33048,32824,33145,33040], recommended:'answer' },
  { start:'reversi', moves:[32922,33106,32915,32866,33130,32818,33057,32916,32781,32936,33082,33073,32849,49154,2209,1812], recommended:'answer', only:['answer','check'] },
  { start:'go', moves:king(3), recommended:'twin', only:'twin' },
  { start:'reversi', moves:rc4.slice(0,3), recommended:'answer' },
  // 両隅の王。ai/browser/corner-tree.mjs で全応手を検査した出題用の局面。
  { start:'go', moves:[32775,32768,32850,32853,33100,33093,33102,33096,33104,33097,33108,33099,49153,33120,49153,33101,49153,33121,49153,33110,49156,33094,33092], recommended:'twin', only:'twin' },
  // trial64/0-0-000 行819。王の二択と6か所では途中の変更条件が異なり、同じ棋譜を再生できない。
  { start:'go', moves:[32839,32888,32911,33143,32919,32953,33096,32935,33119,33023,32998,33133,32768,33122,33134,33141,33040,32830,33071,32987,32999,33085,33097,33138,33102,33084,33112,33099,33120,33136,33128,33107,33101,33091,33129,33130,33121,33139,33113,33137,33089,33132,33105,33114,33110,33147,33124,33146,33108,49156,33116,33106,33125,33117,33118,33090,33094,33142,33123,33140,33109,33131,33098,33100], recommended:'later', only:['answer','later','check','beta'] },
  // trial256/0-2-000 行730。16手目に白が置いた駒を生かす。
  { start:'reversi', moves:[32858,33122,33130,33106,33044,32908,33045,32818,33113,32910,32989,32869,32903,33048,33137,33037], recommended:'answer', only:['answer','later','check'] },
  // trial256/2-3-000 行679。白のクイーンがg8からe8へ王手。23手目の前。
  { start:'reversi', moves:[33043,33106,32913,32930,32877,32917,32989,33108,32918,33142,33087,33125,33004,33141,32829,33134,33114,32894,33135,32968,49154,3389,3902], recommended:'check', only:['answer','check'] },
  // service-scan3/2-2-000-00 行2422。19手目に王手を防いで囲碁へ。実戦の続きは twoPaths に収録。
  { start:'reversi', moves:[32858,33106,32778,33003,32938,33122,32940,32898,33097,32912,33024,32997,49154,2412,386,640,528,2218,346], recommended:'check', only:['answer','check'] },
  // service-semi48/0-2-000-00 行1099、番号1559。9手は両版とも同じ。実戦の白は10手目にPe4。
  { start:'go', moves:[32867,32894,32932,32831,33077,33134,33014,33067,32957], recommended:'six', only:['answer','six'] },
  // service-final64/2-2-000-01 行1736、番号1653。黒Nc1でc2の王が黒に返る。
  { start:'reversi', moves:[33114,33106,32778,32939,32941,33117,32862,32977,32930,33113,32984,33104,33011,32864,33065,32899,49153,33026], recommended:'six', only:'six' },
  // service-final256/0-0-000-00 行0、番号147。最初の10手で黒6枚、白8枚。
  { start:'reversi', moves:[33114,33122,33130,33106,32787,32916,33109,32811,32842,32937], recommended:'six', only:'six' },
];

export function available(p: Exercise, variant: Variant) {
  return typeof p.only==='string' ? p.only===variant : p.only?.includes(variant) ?? true;
}

export function trialStart(index: number, variant: Variant, start: Mode) {
  const p = positions[index];
  if (!p || !available(p,variant)) throw Error('Unsupported practice position');
  const state = p.moves.reduce(perform,newGame(index===0 ? start : p.start,variants[variant]));
  if (state.stage !== 'move') throw Error('Not a playable position');
  return state;
}

/** 同じ王手への応手。チェスの続きだけを全合法手から確かめた仮想手順にする。 */
export function twoPaths() {
  const start=trialStart(12,'check','reversi');
  const stay=playTurn(start,{type:'move',from:37,to:36});
  const changed=perform(perform(start,2341),49155);
  const actual=[start,changed];
  for (const m of [33126,33118,33117,33110,33125,33109,49152,49152]) {
    actual.push(perform(actual.at(-1)!,m));
  }
  return {actual,chess:[start,stay,perform(stay,2438)]};
}

/** 実戦と同じ17手の後、両方ともチェスに変更する。 */
export function whitePuzzle() {
  const start=trialStart(14,'six','reversi');
  function line(first:number,second:number,third:number) {
    const enter=perform(perform(start,first),49154);
    const reply=perform(enter,second);
    return [start,enter,reply,perform(reply,third)];
  }
  return {actual:line(32799,586,926),chess:line(32979,1162,2137),capture:line(32979,1162,2201)};
}

/** 白の12手目は着点だけでなく駒種も全て調べる。評価対象は変更の可否まで。 */
export function firstChanceReplies(afterBlack:GameState) {
  const replies=legalMoves(afterBlack).map(m=>applyMove(afterBlack,m));
  const early=replies.filter(s=>s.stage==='change');
  const answers=replies.filter(s=>s.stage==='move'&&legalMoves(s).some(m=>applyMove(s,m).stage==='change'));
  return {total:replies.length,early:early.length,answers:answers.length};
}

export function firstChanceReplay() {
  const frames=[trialStart(15,'six','reversi')];
  // 12手目の駒を置いた状態と、宣言で王が入れ替わった状態の両方を見せる。
  for(const code of [33010,32881,49154,3826,3313]) frames.push(perform(frames.at(-1)!,code));
  return frames;
}
