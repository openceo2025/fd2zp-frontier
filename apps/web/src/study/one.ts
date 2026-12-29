import {
  applyMove, isRecordedEdition, legalMoves, nextMode, playTurn, trialSettings,
  type Color, type GameState, type Move,
} from '@three-rules/engine';
import { token } from './study-move';

export type Choice = 'you' | 'ai';
export type Comparison = Record<Choice, GameState[]>;
export type Prediction = Choice | 'tie' | 'unsure';
type Think = (position: GameState, signal: AbortSignal) => Promise<GameState>;

// 端末の思考エンジンは通算400手まで。途中結果は採点しない。
export const STOP = 400;

export function playable(s: GameState) {
  return isRecordedEdition(s.edition) && !trialSettings(s.edition)?.counter &&
    s.log.length < STOP && s.stage === 'move' && !s.result;
}

export function startOne(root: GameState, move: Move, change: boolean): Comparison {
  if (!playable(root)) throw Error('Unsupported position');
  const to = change ? nextMode(root) : null;
  if (change && !to) throw Error('No next rule');
  return { you:[root,playTurn(root,move,to??undefined)], ai:[root] };
}

export function identical(pair: Comparison) {
  const a=pair.you[1]?.log.at(-1), b=pair.ai[1]?.log.at(-1);
  return !!a && !!b && token(a.move)===token(b.move) && a.change?.to===b.change?.to;
}

export function finished(pair: Comparison) {
  return [pair.you,pair.ai].every(path=>{
    const s=path.at(-1)!;
    return !!s.result || s.log.length>=STOP;
  });
}

export function score(path: GameState[], side: Color) {
  const result=path.at(-1)?.result;
  if (!result) return null;
  return result.winner ? Number(result.winner===side) : .5;
}

export function verdict(pair: Comparison) {
  const side=pair.you[0]!.turn;
  const a=score(pair.you,side), b=score(pair.ai,side);
  if (a===null || b===null) return null;
  return a===b ? 'tie' : a>b ? 'you' : 'ai';
}

/** チェスに替えた次の自分の手で詰んだときだけ、相手の別の受けも確認する。
 * 短い受けの解説用。切り返せる枝や未調査の枝があれば証明を表示しない。 */
export function mateAfterSwitch(line: GameState[]) {
  const index=line.length-3;
  const switched=line[index], who=switched?.log.at(-1)?.color;
  if (index<1 || !switched || switched.log.at(-1)?.change?.to!=='chess' ||
      line.at(-1)?.result?.reason!=='checkmate' || line.at(-1)?.result?.winner!==who) return null;
  const replies=legalMoves(switched);
  if (!replies.length || replies.length>12) return null;
  const branches=[];
  for (const m of replies) {
    const reply=applyMove(switched,m);
    if (reply.stage!=='move'||reply.turn!==who) return null;
    const actual=token(m)===token(line[index+1]!.log.at(-1)!.move);
    const chosen=token(line[index+2]!.log.at(-1)!.move);
    let found:GameState|undefined;
    for(const answer of legalMoves(reply)) {
      if (actual&&token(answer)!==chosen) continue;
      const end=applyMove(reply,answer);
      if (end.result?.reason==='checkmate'&&end.result.winner===who) {found=end;break}
    }
    if (!found) return null;
    branches.push({reply,finish:found,actual});
  }
  if (!branches.some(b=>b.actual)) return null;
  return {index,branches};
}

/** 相手の読み方も、その後の自分側の読み方も同じ。観測済みの分岐は再抽選しない。
 * 片方が早く終わったらそこで固定。中断したら最後に渡した盤から再開できる。 */
export async function followOne(start: Comparison, until: number, signal: AbortSignal,
  think: Think, show: (v: Comparison)=>void): Promise<Comparison> {
  if (!Number.isInteger(until)||until<1||until>STOP) throw Error('Invalid limit');
  let pair=start;
  const can=(line: GameState[])=>line.length<=until && playable(line.at(-1)!);
  signal.throwIfAborted();
  while (can(pair.you)||can(pair.ai)) {
    const who=can(pair.ai)&&(!can(pair.you)||pair.ai.length<=pair.you.length)?'ai':'you';
    const line=pair[who], state=line.at(-1)!;
    const next=await think(state,signal);
    signal.throwIfAborted();
    if (next.log.length!==state.log.length+1 || next.stage==='change' || next.edition!==state.edition) {
      throw Error('Invalid continuation');
    }
    pair={...pair,[who]:[...line,next]};
    // 同じ着手でも宣言の有無は別。両方が一致して初めて1本の棋譜を使う。
    if (identical(pair)) {
      const shared=pair.ai.length>=pair.you.length ? pair.ai : pair.you;
      pair={you:shared,ai:shared};
    }
    show(pair);
  }
  return pair;
}
