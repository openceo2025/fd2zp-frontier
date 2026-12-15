import {
  BETA1_ID, EVEN3_ID, MODES, applyMove, hasChange, legalMoves, newGame, phasePly, playTurn,
  type GameState, type Move,
} from '@three-rules/engine';
import { token } from './study-move';

// β1「pure」の1回目の変更を含む4,828局から、第2種目3手目の直前で止めた。
// 同じ実戦を、手番、色、キング、パス、履歴を保存して2つの版で指し直す。
export const samples = [
  { id:3165, start:'go', turn:32793, moves:[32931,32888,32875,32938,32930,33136,33001,33138,33128,33121,49156,33056,33048] },
  { id:18, start:'reversi', turn:1347, moves:[33132,33117,33108,33131,33122,32948,32938,33065,33138,32955,32936,33120,32984,33121,32986,33137,33072,33045,33110,32781,33069,33106,49154,216,917] },
  { id:2094, start:'chess', turn:33116, moves:[1804,49153,2291,49153,1153,49153,1827,49153,1810,49153,2096,49153,1180,49153,2356,49153,1669,49153,2491,49153,1350,49153,934,49153,2138,49153,2738,49153,391,49153,1486,49153,1249,49153,2933,49153,64,49153,1568,49153,1683,49153,2486,49153,1227,49153,2551,49153,1414,49153,2161,49155,33123,33131] },
] as const;

const keep=0xc001;

export function example(i:number) {
  if (i>=samples.length && MODES[i-samples.length]) return newGame(MODES[i-samples.length]!,BETA1_ID);
  const sample=samples[i];
  if (!sample) throw Error('No position');
  let s=newGame(sample.start,BETA1_ID);
  for (let j=0;j<sample.moves.length;j++) {
    const m=legalMoves(s).find(m=>token(m)===sample.moves[j]);
    if (!m) throw Error('Example move');
    const next=sample.moves[j+1] ?? 0;
    if (next>=keep) j++;
    s=playTurn(s,m,next>keep?MODES[next-keep-1]:undefined);
  }
  return s;
}

// β1の行動をE3でも一手ずつ再生。変更可能な手が増えた場合、宣言なしは見送りになる。
// 研究中の対局は元の棋譜と別物。欠けていた王を後から補ったり、未使用の権利を復活させたりしない。
export function compareFrom(s:GameState) {
  if (s.edition!==BETA1_ID || s.stage!=='move' || s.modes.length>2) throw Error('Not a β1 start');
  let e3=newGame(s.modes[0]!,EVEN3_ID);
  for (const e of s.log) e3=playTurn(e3,e.move,e.change?.to);
  if (e3.turn!==s.turn || e3.mode!==s.mode || e3.stage!=='move') throw Error('Incompatible turn');
  return {beta:s,e3};
}

export function windows(positions:readonly GameState[]) {
  return positions.filter(s=>s.edition===BETA1_ID && s.stage==='move' && s.modes.length===2 &&
    hasChange(s) && phasePly(s)>=2 && phasePly(s)<22);
}

// 変更できる手数は種類や昇格別。盤上の印は置く場所か、動かせる駒の位置。
export function options(s:GameState) {
  const at=new Set<number>();
  const turns:Move[]=[];
  let pass=false;
  for (const m of legalMoves(s)) {
    if (applyMove(s,m).stage!=='change') continue;
    turns.push(m);
    if (m.type==='pass') pass=true;
    else at.add(m.type==='place' ? m.at : m.from);
  }
  return {turns,at,pass};
}
