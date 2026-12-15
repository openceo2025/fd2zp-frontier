// 初期配置から配布版A50（黒・64回）と候補を絞った5手読み（白）が指したβ1の一局。
// ai/reports/frontier-next/d7.json と d7-checked.json。モデルの数値は同じ局面から別々に再測定。
import { BETA1_ID, legalMoves, newGame, playTurn, type GameState } from '@three-rules/engine';
import { token } from './study-move';

export const moves = [
  33132,32861,33108,33003,33122,32981,33110,33043,32914,32949,33126,33054,32935,32906,
  32834,33105,32784,33089,33074,33091,33066,33125,33022,33133,33099,32819,2866,2851,
] as const;
export const choices = {
  A50:[33099,33099,33099],
  B40:[33014,32971,32971],
  short:[33114,33114,33134],
} as const;

export function make(s:GameState,code:number,change=false) {
  const m=legalMoves(s).find(m=>token(m)===code);
  if (!m) throw Error('Invalid study move');
  return playTurn(s,m,change?'chess':undefined);
}

export function positions() {
  const list=[newGame('reversi',BETA1_ID)];
  moves.forEach((m,i)=>list.push(make(list.at(-1)!,m,i===25)));
  return list;
}
export const kingF6 = 0x8000+45;

// 25手目をどれにすると、白がその次の手からチェスへの変更で詰ませられるか。
// 表にない手については先の勝敗を断定しない。全応手の一致は d7.test.ts で調べる。
export function winningEntry(black:number,king=false) {
  if (king) return undefined;
  if (black===32986) return 32826; // Bc4 → Kc8
  if ([32971,33099,33114].includes(black)) return moves[25]; // Bd2、Pd2、Pc4 → Kd7
  return undefined;
}
