import {
  BETA1_ID, declareChange, declineChange, newGame, playTurn, legalMoves, type GameState,
} from '@three-rules/engine';
import raw from '../../../../ai/reports/frontier-next/hold-models.json';
import { perform } from './read';
import { token } from './study-move';

export const record = raw;
export type Act = (typeof record.proof)[number]['acts'][number];
export interface Attempt {
  action: Act;
  mates: Record<number,number>;
}
export function start() {
  const s=perform(raw.prefix.reduce(perform,newGame('go',BETA1_ID)),raw.move);
  if (s.log.length!==65 || s.stage!=='change' || s.mode!=='reversi' || s.log.at(-1)!.color!=='B') {
    throw new Error('Unexpected study position');
  }
  return {s,fire:declareChange(s,'chess'),hold:declineChange(s)};
}
export function make(s:GameState,n:number,cut=false) {
  const m=legalMoves(s).find(x=>token(x)===n);
  if(!m)throw Error('Illegal response');
  return playTurn(s,m,cut?'chess':undefined);
}
export function choose(i:number,move:number,cut:boolean):Attempt {
  const action=record.proof[i]!.acts.find(a=>a.move===move && a.to===(cut?0:null));
  if(!action)throw Error('Unknown placement');
  return {action,mates:{}};
}
export function solved(v?:Attempt) {
  return !!v?.action.won && v.action.replies.every(r=>r.won || r.finishes.includes(v.mates[r.move]??-1));
}
export function guide(i:number):Attempt {
  const action=record.proof[i]!.acts.find(a=>a.won)!;
  const mates=Object.fromEntries(action.replies.filter(r=>!r.won).map(r=>[r.move,r.finishes[0]!]));
  return {action,mates};
}
export function branch(hold:GameState,i:number,v:Attempt|undefined,j:number) {
  const frames=[hold,make(hold,record.proof[i]!.second)];
  if(!v)return {frames,stage:'place'} as const;
  const a=v.action;
  const after=make(frames[1]!,a.move,a.to===0);
  frames.push(after);
  const response=a.won?a.replies[j]!:a.replies.find(r=>!r.won && !r.finishes.length)!;
  const third=make(after,response.move);
  frames.push(third);
  if(!a.won)return {frames,stage:'retry'} as const;
  if(response.won){
    if(third.result?.winner!=='B')throw Error('Inconsistent final score');
    return {frames,stage:'disc'} as const;
  }
  const finish=v.mates[response.move];
  if(finish===undefined)return {frames,stage:'mate',response} as const;
  if(!response.finishes.includes(finish))throw Error('Not a mating move');
  const last=make(third,finish);
  if(last.result?.winner!=='B'||last.result.reason!=='checkmate')throw Error('Inconsistent mate');
  frames.push(last);
  return {frames,stage:'finish',response} as const;
}
