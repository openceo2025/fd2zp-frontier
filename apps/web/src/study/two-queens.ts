import {
  ANSWER15_ID, legalMoves, newGame, playTurn, type GameState, type Move,
} from '@three-rules/engine';
import { token, preview } from './study-move';

// 黒のRc4に白Pe3を指定。以後端末用B40（白、64探索）の応手をA50に指した実戦。黒64・256で同じ14手。
// リバーシ第1手からの全局の強制手順という意味ではない。
export const route = [32922,33108,32789,33042,33098,32918,33102,32925,32855,32839,32939,33061,918,2013] as const;
export type Play = {move:Move; change:boolean};
export type Test = {reply?:Play; state:GameState; forced:boolean; lines:number};

export function moveAt(s:GameState,id:number) {
  const m=legalMoves(s).find(m=>token(m)===id);
  if(!m)throw Error('Study move missing');
  return m;
}

export function demonstration() {
  const boards=[newGame('reversi',ANSWER15_ID)];
  for (const [i,n] of route.entries()) {
    const s=boards.at(-1)!;
    boards.push(playTurn(s,moveAt(s,n),i===11?'chess':undefined));
  }
  return boards;
}

/** 宣言する手も、同じマスの別駒も、同じ着手をして温存する手も別に調べる。 */
export function* allTurns(s:GameState) {
  if(s.result)return;
  for(const move of legalMoves(s)) {
    const {fire,stay}=preview(s,move);
    if(fire)yield {move,change:true,state:fire};
    yield {move,change:false,state:stay};
  }
}

export function after(s:GameState,p:Play) {
  const a=preview(s,p.move);
  if(!p.change)return a.stay;
  if(!a.fire)throw Error('Illegal switch');
  return a.fire;
}

export function winsInOne(s:GameState) {
  return Array.from(allTurns(s)).filter(p=>p.state.result?.winner==='W');
}

/** 到達するのは応答15の11手目直後。白の選んだ着手に対する黒の全応手で調べる。
 * 不成立の証拠は一つで十分。成功時に途中を省略しない。 */
export function examine(s:GameState,p:Play):Test {
  if(s.edition!==ANSWER15_ID || s.turn!=='W' || s.log.length!==11 || s.result)
    throw Error('Only test the twelfth move');
  const next=after(s,p);
  if(next.result)return {state:next,forced:next.result.winner==='W',lines:0};
  let lines=0, first:Test|undefined;
  for(const {move,change,state} of allTurns(next)) {
    lines++;
    const reply={move,change};
    const proof={reply,state,forced:false,lines};
    if(!winsInOne(state).length)return proof;
    first??=proof;
  }
  if(!first)throw Error('Opponent has no turn');
  return {...first,forced:true,lines};
}

export function attacks(s:GameState) {
  return Array.from(allTurns(s)).filter(p=>examine(s,p).forced).map(({move,change})=>({move,change}));
}

export function firstDifference(s:GameState) {
  const i=s.log.findIndex((item,j)=>token(item.move)!==route[j] ||
    (item.change?.to??null)!==(j===11?'chess':null));
  return i<0 ? null : i+1;
}

/** 最初の駒だけをナイトからポーンに替える。他は黒の受け、白のルークまで同じ。 */
export function pawnInstead(root:GameState) {
  let s=root;
  for(const [i,id] of [(5<<6)|(route[11]&63)|0x8000,route[12],route[13]].entries()){
    s=after(s,{move:moveAt(s,id),change:i===0});
  }
  return s;
}
