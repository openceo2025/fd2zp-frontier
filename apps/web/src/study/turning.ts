import {
  applyMove, declareChange, legalMoves, gameForReplay, playTurn, SINGLE3_ID, EVEN3_ID,
  type GameState, type Piece,
} from '@three-rules/engine';
import { perform } from './read';
import { token } from './study-move';
import pairs from './turning.json';

type Finish = {reply:number; ends:number[]};
export type Attack = {put:number; mates:Finish[]};
export type Defense = {answer:number; attacks:Attack[]};
export type Tale = {
  index:number;
  prefix:number[];
  first:number;
  wrong:[number,number][];
  replies:Defense[];
  miss?:[number,number,number,number,number];
  ai:['reader'|'a50'|'b40',number,number,boolean][];
};
export const tales=pairs as unknown as Tale[];
export type Play = {first?:number; b:number; third?:number; d:number; last?:number};
export const emptyPlay:Play={b:0,d:0};
export type Tally=ReadonlySet<string>;
export const stamp=(b:number,c:number,d:number)=>[b,c,d].join('/');
export function readThrough(answer:Defense,done:Tally) {
  return answer.attacks.some(c=>c.mates.every(d=>done.has(stamp(answer.answer,c.put,d.reply))));
}
export function steps(q:Tale,edition=q.index===2434?SINGLE3_ID:EVEN3_ID) {
  return q.prefix.reduce(perform,gameForReplay('go',edition));
}
export function completed(q:Tale,run:Play) {
  const b=q.replies[run.b]!;
  const c=b.attacks.find(m=>m.put===run.third)!;
  return stamp(b.answer,c.put,c.mates[run.d]!.reply);
}
export function line(q:Tale,run:Play,root=steps(q)) {
  const frames=[root];
  let here=root;
  function add(a:number,fire=false) {
    here=perform(here,a);
    if (fire) here=declareChange(here,'chess');
    if (here.stage==='change') throw Error('Unexpected early change');
    frames.push(here);
  }
  const result=(stage:'first'|'third'|'fifth'|'denied'|'escape'|'missed'|'won')=>({frames,stage,here});
  if (run.first===undefined) return result('first');
  add(run.first);
  if(run.first!==q.first){
    const defense=q.wrong.find(([m])=>m===run.first);
    if (!defense) throw Error('Missing reply');
    add(defense[1]);
    return result('denied');
  }
  const b=q.replies[run.b]!;
  add(b.answer);
  if(run.third===undefined)return result('third');
  add(run.third,true);
  const c=b.attacks.find(t=>t.put===run.third);
  if(!c){
    const guard=legalMoves(here).find(m=>{
      const after=applyMove(here,m);
      return after.result ? after.result.winner!==root.turn :
        !legalMoves(after).some(e=>applyMove(after,e).result?.winner===root.turn);
    });
    if(!guard) throw Error('Missing forced mate');
    add(token(guard));
    return result('escape');
  }
  const d=c.mates[run.d]!;
  add(d.reply);
  if(run.last===undefined)return result('fifth');
  add(run.last);
  if(d.ends.includes(run.last)!==(here.result?.winner===root.turn && here.result.reason==='checkmate'))
    throw Error('Final move disagrees with the proof');
  return result(d.ends.includes(run.last)?'won':'missed');
}

export function example(q:Tale,b=0,put?:number,d=0):Play {
  const defense=q.replies[b]!;
  const c=defense.attacks.find(x=>x.put===put)??defense.attacks[0]!;
  return {first:q.first,b,third:c.put,d,last:c.mates[d]!.ends[0]!};
}

export type Milestone = {state:GameState; at:number; piece:Piece; before?:Piece};
// 最後に動かした駒のIDを追う。最終局面で王手している駒と一致するとは限らない。
export function trail(end:GameState) {
  const m=end.log.at(-1)?.move;
  if (!end.edition || end.result?.reason!=='checkmate'||m?.type!=='move')throw Error('Expected a mate');
  const target=end.board[m.to]!.id;
  const milestones:Milestone[]=[];
  let s=gameForReplay('go',end.edition);
  for(const e of end.log){
    s=playTurn(s,e.move,e.change?.to);
    const at=s.board.findIndex(p=>p?.id===target);
    if (at<0)continue;
    const piece=s.board[at]!;
    const last=milestones.at(-1);
    if (!last || last.piece.color!==piece.color||last.piece.kind!==piece.kind||e.change||at!==last.at) {
      milestones.push({state:s,at,piece,before:last?.piece});
    }
  }
  if(milestones.at(-1)?.state.log.length!==end.log.length)throw Error('Missing final move');
  return milestones;
}

export function computerLine(q:Tale):Play|undefined {
  if (!q.miss)return;
  const [first,answer,third,response,last]=q.miss;
  const b=q.replies.findIndex(v=>v.answer===answer);
  const c=q.replies[b]?.attacks.find(v=>v.put===third);
  const d=c?.mates.findIndex(v=>v.reply===response);
  if (first!==q.first || !c || d===undefined || d<0 || c.mates[d]!.ends.includes(last))
    throw Error('AI attempt is not a last-move miss');
  return {first,b,third,d,last};
}
