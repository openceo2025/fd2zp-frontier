import {
  BETA1_ID, legalMoves, newGame, playTurn, type GameState, type Square,
} from '@three-rules/engine';
import { canReadDiscs, readDiscs, type DiscChoice } from '@three-rules/engine/reading';
import { playCode, token } from './study-move';

export interface DiscExample {
  number:number;
  only:boolean;
  position:number[];
  attack:number|null;
  answers:Record<string,number>;
}

export interface StudyDisc {
  root:GameState;
  choices:DiscChoice[];
  trap:boolean;
  answer:(Square|null)[];
  example?:DiscExample;
  original?:number;
}

export function discProblem(root:GameState,example?:DiscExample,original?:number):StudyDisc {
  const choices=readDiscs(root);
  const trap=choices.every(c=>c.margin<0);
  const answer=choices.filter(c=>{
    if (!trap) return c.margin>=0;
    if (example?.only) return c.replies.length>1 && c.replies.filter(r=>r.margin<0).length===1;
    return c.replies.some(v=>v.margin>=0);
  }).map(c=>c.at);
  return {root,choices,trap,answer,example,original};
}

export function discExample(example:DiscExample) {
  const root=example.position.reduce(playCode,newGame('chess',BETA1_ID));
  const entry=discProblem(root,example);
  if(entry.trap!==(example.attack!==null)) throw Error('Inconsistent endgame');
  return entry;
}

export function discFrames(history:GameState[]) {
  return history.filter(s=>canReadDiscs(s));
}

export function matches(answer:(Square|null)[],picks:ReadonlySet<Square|null>) {
  return picks.size===answer.length && answer.every(k=>picks.has(k));
}

// 休みやKの配置義務も通常のルールで処理。出題時に指定した駒があれば同じ駒を使う。
export function playAt(s:GameState,at:Square|null,code?:number|null) {
  const legal=legalMoves(s).filter(m=>at===null?m.type==='pass':m.type==='place'&&m.at===at);
  const chosen=legal.find(m=>token(m)===code)??legal[0];
  if(!chosen) throw Error('Illegal endgame move');
  return playTurn(s,chosen);
}

export function firstChoice(p:StudyDisc,c:DiscChoice,code?:number) {
  return playAt(p.root,c.at,p.example?.attack??code??p.original);
}

/** 選んだ応手から終局まで、各手番で最終石差が最大になる手を一つ選ぶ。 */
export function finish(p:StudyDisc,c:DiscChoice,index:number,aiCode?:number) {
  const frames=[p.root,firstChoice(p,c,p.trap?undefined:aiCode)];
  const reply=c.replies[index];
  if(reply) frames.push(playAt(frames[1]!,reply.at,p.trap?aiCode:undefined));
  while(!frames.at(-1)!.result) {
    const s=frames.at(-1)!;
    const best=readDiscs(s).reduce((a,b)=>a.margin<b.margin?b:a);
    frames.push(playAt(s,best.at));
  }
  const last=frames.at(-1)!;
  const margin=last.board.reduce((n,v)=>n+(!v?0:v.color===p.root.turn?1:-1),0);
  if(margin!==(reply?.margin??c.margin)) throw Error('Endgame outcome and reading differ');
  return frames;
}
