import {
  BETA1_ID, MODES, legalMoves, newGame, playTurn, type Color, type GameState, type LogEntry,
} from '@three-rules/engine';
import type { LocalModel } from '../game/portable';
import bank from './course.json';
import { token } from './study-move';

type Example = { line:number[]; mode:number; reason:string; winner:number; ply:number };
type Entry = { start:number[]; games:Partial<Record<string,Example>> };
export const course:readonly Entry[]=bank;
export const budgets=[64,256] as const;
export type Budget=typeof budgets[number];
export const codeFor=(model:LocalModel,budget:Budget,side:Color)=>[model,budget,side].join('-');

function next(s:GameState,code:number) {
  const m=code & 0xffff;
  const to=code>>>16;
  const move=legalMoves(s).find(x=>token(x)===m);
  if (!Number.isSafeInteger(code)||code<0||code>=4*65536||!move) throw Error('Invalid study move');
  return playTurn(s,move,to ? MODES[to-1] : undefined);
}

/** 6手目まで色・駒種と全ての履歴を保持。新たな配置へ飛ばさない。 */
export function opening(item:Entry) {
  const start=item.start.reduce(next,newGame('reversi',BETA1_ID));
  if (start.log.length!==6||start.turn!=='B'||start.mode!=='reversi'||start.result||start.modes.length!==1)
    throw Error('Invalid study opening');
  return start;
}

export function reference(start:GameState,row:Example) {
  const frames=[start];
  for (const code of row.line) frames.push(next(frames.at(-1)!,code));
  const last=frames.at(-1)!;
  const ok=row.reason==='limit' ? !last.result && row.ply===400 && row.winner===2 :
    last.result?.reason===row.reason && last.result.winner===(['W','B',null] as const)[row.winner];
  if (!ok||last.log.length!==row.ply||last.mode!==MODES[row.mode]) throw Error('Invalid study result');
  return frames;
}

export function personal(start:GameState,end:GameState) {
  const frames=[start];
  for (const e of end.log.slice(start.log.length)) {
    frames.push(playTurn(frames.at(-1)!,e.move,e.change?.to));
  }
  // 投了や時間切れで終わった場合は着手だけでは終局が再現されない。
  frames[frames.length-1]=end;
  return frames;
}

export function difference(a:LogEntry[],b:LogEntry[]) {
  for (let i=0;i<Math.min(a.length,b.length);i++) {
    if (token(a[i]!.move)!==token(b[i]!.move)||a[i]!.change?.to!==b[i]!.change?.to) return i+1;
  }
  return null;
}
