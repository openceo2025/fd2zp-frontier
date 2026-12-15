import { applyMove, BETA1_ID, declareChange, legalMoves, newGame, playTurn,
  type Color, type GameState, type Kind, type Move } from '@three-rules/engine';
import data from '../../../../ai/reports/frontier-next/shore-play.json';

export const shoreTasks=data.tasks;
export const firstInGame=data.main;
export const pass=64;

function decode(code:number): Move {
  if (code===0xc000) return {type:'pass'};
  if (code<0x8000 || code>=0x8180) throw Error('Expected a placement');
  return {type:'place',kind:'KQRBNP'[(code>>6)&7] as Kind,at:code&63};
}

export function shoreRoot(i:number) {
  const q=shoreTasks[i]!;
  let s=newGame('go',BETA1_ID);
  for(const token of q.history)s=playTurn(s,decode(token));
  if (s.turn!==(q.ply%2?'B':'W') || s.log.length+1!==q.ply || s.result) throw Error('Wrong position');
  return s;
}

export function modelPick(i:number,model:'a50'|'b40',reads:'8'|'64'|'256') {
  const [token,to]=data.models[model].answers[reads][i]!;
  const move=decode(token!);
  const at=move.type==='place'?move.at:pass;
  return {move,at,fire:to===2,hit:to===2 && shoreTasks[i]!.answers.includes(at)};
}

// β1では3手目までチェスに移れず、置ける駒種が変わっても合法マスと得点は同じ。
// ポーンを優先し、王の配置義務等で置けないときは、その手番の合法な1種を使う。
export function points(s:GameState) {
  const sites=new Map<number,Move>();
  for(const m of legalMoves(s)){
    if(m.type==='move')throw Error('Unexpected chess move');
    const k=m.type==='pass'?pass:m.at;
    if(!sites.has(k) || m.type==='place' && m.kind==='P')sites.set(k,m);
  }
  return sites;
}

export function tally(s:GameState) {
  const n={B:0,W:0,empty:0};
  for(const p of s.board)n[p?p.color:'empty']++;
  return n;
}

function result(t:GameState,color:Color) {
  const n=tally(t);
  const margin=color==='B'?n.B-n.W:n.W-n.B;
  // 続行を勝ちと扱わない。勝ちがない手では「3手で終わらない」反例を優先。
  return t.result?margin:-65;
}

export interface End { at:number; state:GameState; score:number }
export interface Counter {
  at:number; state:GameState; ends:End[]; score:number;
}
export interface Reply {
  at:number; state:GameState; counters:Counter[]; score:number;
}
export interface Attempt {
  at:number; into:GameState; replies:Reply[]; forced:boolean;
}
const weak=(a:{score:number},b:{score:number})=>a.score-b.score;
export function conclude(s:GameState,at:number,actor:Color):Counter {
  const m=points(s).get(at);
  if(!m)throw Error('Illegal return');
  const t=applyMove(s,m);
  const ends=Array.from(points(t),([site,v])=>{
    const u=applyMove(t,v);
    return {at:site,state:u,score:result(u,actor)};
  }).sort(weak);
  return {at,state:t,ends,score:ends[0]?.score??result(t,actor)};
}

export function investigate(s:GameState,at:number):Attempt|undefined {
  const m=points(s).get(at);
  if(!m)return;
  const t=applyMove(s,m);
  if(t.stage!=='change')return;
  const into=declareChange(t,'reversi');
  const replies:Reply[]=[];
  for(const [point,move] of points(into)){
    const state=applyMove(into,move);
    const counters=Array.from(points(state).keys(),k=>conclude(state,k,s.turn)).sort((a,b)=>b.score-a.score);
    const score=counters[0]?.score??result(state,s.turn);
    replies.push({at:point,state,counters,score});
    if(score<=0)return {at,into,replies:[replies.at(-1)!],forced:false};
  }
  if (!replies.length)throw Error('No replies');
  return {at,into,replies:replies.sort(weak),forced:true};
}
