import {
  applyMove, declareChange, declineChange, legalMoves, newGame, STUDY3_ID, playTurn, squareName,
  type Color, type GameState, type Move,
} from '@three-rules/engine';
import problems from '../../../../ai/reports/frontier-next/fork-verified.json';
import { perform } from './read';

export type Plan = {
  move:number;
  change:boolean;
  proof?: number[][];
  stop?:number;
};
export type Second = {second:number; hold:boolean; cut:boolean; options:Plan[]};
export type Task = {first:number; history:number[]; owner:Color; guards:number[][]; replies:Second[]};
export const tasks=problems.tasks as Task[];
export const pass=0xc000;
const kind=(k:string)=>'KQRBNP'.indexOf(k);
export const token=(m:Move)=>m.type==='pass'?pass:m.type==='place'?0x8000|(kind(m.kind)<<6)|m.at:
  m.from|(m.to<<6)|(m.promotion?kind(m.promotion)<<12:0);
export function notation(code:number) {
  if(code<0)return '';
  if(code===pass)return '—';
  if(code&0x8000)return 'KQRBNP'[(code>>6)&7]!+squareName(code&63);
  return squareName(code&63)+'–'+squareName((code>>6)&63)+(code>>12?'='+ 'KQRBNP'[code>>12]:'');
}
export function position(q:Task) {
  let s=newGame('go',STUDY3_ID);
  for(const [i,n] of q.history.entries()) {
    const t=perform(s,n);
    s=i===q.history.length-1?declareChange(t,'reversi'):t.stage==='change'?declineChange(t):t;
  }
  if(s.mode!=='reversi'||s.turn!==q.owner||s.result)throw Error('Invalid study prefix');
  return s;
}
export function tryMove(s:GameState,code:number,fire=false) {
  const m=legalMoves(s).find(m=>token(m)===code);
  if(!m)throw Error('No such move');
  return playTurn(s,m,fire?'chess':undefined);
}
export function preview(s:GameState,m:Move) {
  const after=applyMove(s,m);
  if(after.stage==='change')return {stay:declineChange(after),fire:declareChange(after,'chess')};
  return {stay:after};
}
export interface Run {
  first?:number;
  defense:number;
  third?:Plan;
  reply:number;
  last?:number;
}
export const empty:Run={defense:0,reply:0};
export type Outcome='start'|'wrongFirst'|'choose'|'wrongThird'|'finish'|'wrongLast'|'won';
export function play(q:Task,root:GameState,run:Run) {
  const frames=[root];
  let now=root;
  const push=(m:number,change=false)=>{ now=tryMove(now,m,change); frames.push(now); };
  const view=(step:Outcome)=>({step,frames,now});
  if(run.first===undefined)return view('start');
  push(run.first);
  if(run.first!==q.first){
    const guard=q.guards.find(([a])=>a===run.first)?.[1];
    if(guard===undefined)throw Error('Unknown attempt');
    push(guard);
    return view('wrongFirst');
  }
  const branch=q.replies[run.defense]!;
  push(branch.second);
  const a=run.third;
  if(!a)return view('choose');
  if(!branch.options.includes(a))throw Error('Wrong branch');
  push(a.move,a.change);
  if(!a.proof){
    if(a.stop===undefined)throw Error('Missing defense');
    if(a.stop>=0)push(a.stop);
    return view('wrongThird');
  }
  if(!now.result)push(a.proof[run.reply]![0]!);
  if(!now.result){
    if(run.last===undefined)return view('finish');
    push(run.last);
  }
  return view(now.result?.winner===q.owner?'won':'wrongLast');
}
export function solution(q:Task,j:number,selected?:Plan,reply=0):Run {
  const list=q.replies[j]!.options.filter(o=>o.proof);
  const third=selected?.proof&&list.includes(selected)?selected:list[0]!;
  const i=selected===third?reply:0;
  const last=third.proof![i]?.[1]??-1;
  return {first:q.first,defense:j,third,reply:i,last:last<0?undefined:last};
}
export function nextDefense(q:Task,j:number,visited:number[]) {
  const old=q.replies[j]!;
  const ids=q.replies.map((_,k)=>(j+k+1)%q.replies.length);
  const open=ids.filter(i=>!visited.includes(i));
  const switchGoal=(i:number)=>old.cut&&!old.hold?!q.replies[i]!.cut:!q.replies[i]!.hold;
  return open.find(switchGoal)??open[0]??ids.find(switchGoal)??ids[0]!;
}
