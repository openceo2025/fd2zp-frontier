import {
  applyMove, declareChange, declineChange, legalMoves, MODES, nextMode, playTurn, squareName,
  type GameState, type Move,
} from '@three-rules/engine';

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

export function preview(s:GameState,m:Move) {
  const after=applyMove(s,m);
  if(after.stage==='change')return {stay:declineChange(after),fire:declareChange(after,nextMode(after)!)};
  return {stay:after};
}

/** 検証した試験局の手。下位16ビットは着手、上位は0が見送り、1〜3が変更先。 */
export function playCode(s:GameState,code:number) {
  const m=code & 0xffff;
  const to=code>>>16;
  const move=legalMoves(s).find(x=>token(x)===m);
  if (!Number.isSafeInteger(code)||code<0||code>=4*65536||!move) throw Error('Invalid study move');
  return playTurn(s,move,to ? MODES[to-1] : undefined);
}
