import { BETA1_ID, newGame, squareName, type ChessMove, type GameState } from '@three-rules/engine';
import data from '../../../../ai/reports/frontier-next/proof-five-frontier-b1.json';
import { perform } from './read';

// 自分の3手目 → 相手の4手目 → 5手目の全ての正解。空の対応表は3手目で詰み。
export type Defenses = Record<number,number[]>;
export type Attacks = Record<number,Defenses>;
export type Replies = Record<number,Attacks>;
export interface Five {
  history:string;
  ply:number;
  side:number;
  prefix:number[];
  answers:Record<number,Replies>;
}
export interface Played { third:number; wins:Record<number,number> }
export type Progress=Record<number,Played>;
export const keys=(x:object)=>Object.keys(x).map(Number);
const cost=(q:Five)=>Math.min(...keys(q.answers).map(k=>Object.values(q.answers[k]!).reduce((sum,at)=>{
  const branches=Object.values(at).map(a=>keys(a).length);
  return sum + 1 + Math.min(...branches);
},0)));
// 問題の番号は配布後も固定。必要な応手が少ないものから始まる。
// JSONの別々の着手をTypeScriptが省略可能なプロパティの合併として推定する。
// 全ての枝のキーと合法手の対応は test/five.test.ts で検算する。
export const puzzles=(data.positions as unknown as Five[]).slice().sort((a,b)=>
  cost(a)-cost(b) || a.ply-b.ply || (a.history<b.history?-1:a.history>b.history?1:0));
const kinds='KQRBNP';
export const code=(m:ChessMove)=>m.from|(m.to<<6)|((m.promotion?kinds.indexOf(m.promotion):0)<<12);
export const pawn=(at:number)=>0x8000|(5<<6)|at;
export function label(m:number) {
  return squareName(m&63)+'–'+squareName((m>>6)&63)+(m>>12?'='+kinds[m>>12]:'');
}
export function setup(q:Five) {
  const s=q.prefix.reduce(perform,newGame('go',BETA1_ID));
  if(s.mode!=='reversi' || s.stage!=='move' || s.turn!==(q.side?'B':'W') || s.log.length+1!==q.ply)
    throw Error('Invalid position');
  return s;
}
export function advance(s:GameState,m:number){
  return m>=0x8000 ? perform(perform(s,m),0xc002) : perform(s,m);
}

export function closed(replies:Replies,played:Progress,r:number) {
  const p=played[r];
  if(!p)return false;
  const branch=replies[r]?.[p.third];
  return !!branch && keys(branch).every(f=>branch[f]!.includes(p.wins[f]!));
}
export function completed(replies:Replies,played:Progress) {
  return keys(replies).every(r=>closed(replies,played,r));
}
export function example(replies:Replies) {
  const map:Progress={};
  for(const r of keys(replies)){
    const moves=replies[r]!;
    const a=keys(moves).sort((x,y)=>keys(moves[x]!).length-keys(moves[y]!).length)[0]!;
    const d=moves[a]!;
    const p:Played={third:a,wins:{}};
    for(const f of keys(d))p.wins[f]=d[f]![0]!;
    map[r]=p;
  }
  return map;
}
