import { squareName, type GameState, type Kind, type Square } from '@three-rules/engine';
import solutions from '../../../../ai/reports/frontier-next/playfind-trees.json';
import data from '../../../../ai/reports/frontier-next/playfind.json';
import { color, readProof, type Solution, type Step } from './double';
import { cases, sameCases, type Guess } from './versus';
import { perform } from './read';

type Branch = {tokens:number[]} & (Solution | {guard:number[]});
const TO=0xc002;
const kinds='KQRBNP';
const id=(m:number,c:boolean)=>m*2+Number(c);
if (!sameCases(data.histories) || !sameCases(solutions.map(q=>q.history))) throw Error('Mismatched positions');

const pools=solutions.map(({branches},i)=>{
  const all=branches as unknown as Branch[];
  const ids=new Map<number,number>();
  for (const [k,b] of all.entries()) {
    const key=id(b.tokens[0]!,b.tokens[1]===TO);
    if(ids.has(key)) throw Error('Duplicate action');
    ids.set(key,k);
  }
  return {all,ids,answers:all.map((_,k)=>k).filter(k=> {
    const b=all[k]!;
    return 'winner' in b && b.winner===cases[i]!.actor;
  })};
});
export const pool=(i:number)=>pools[i]!;
export const hit=(i:number,k:number)=>pool(i).answers.includes(k);

export function match(i:number,move:number,fire:boolean) {
  return pool(i).ids.get(id(move,fire));
}
export const selection:Guess=(model,level,i)=>{
  const [move,cut]=data.models[model][level].choices[i]!;
  const k=match(i,move!,cut===1);
  if (k===undefined) throw Error('Unknown engine move');
  return k;
};

export function describe(i:number,k:number) {
  const [token,decision]=pool(i).all[k]!.tokens;
  const at=token!&63;
  const kind=kinds[(token!>>6)&7] as Kind;
  const square=squareName(at);
  return { move:token!,kind,at:at as Square,fire:decision===TO,optional:decision!==undefined,notation:kind+square };
}

export function solution(s:GameState,i:number,k:number):Step {
  const b=pool(i).all[k]!;
  const state=b.tokens.reduce(perform,s);
  if (state.stage==='change') throw Error('Missing declaration');
  if ('winner' in b) {
    const root=readProof(state,b);
    if (hit(i,k)!==(color(b.winner)===s.turn)) throw Error('Mismatched winner');
    return root;
  }
  const root:Step={state,count:0,moves:[]};
  if (b.guard.length) {
    const t=b.guard.reduce(perform,state);
    if (t.stage==='change' || t.result?.winner===s.turn) throw Error('Incorrect defense');
    root.moves.push({tokens:b.guard,to:{state:t,count:0,moves:[]}});
  }
  return root;
}
