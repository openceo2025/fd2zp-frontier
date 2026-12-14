import { BETA1_ID, newGame, parseSquare, playTurn, type Kind } from '@three-rules/engine';

// wave c8h19n0 の7279局。β1の合法手判定を初手から通す。20手目の白がリバーシを宣言。
// 棋譜には在庫・反復・パス・変更の権利を含めて意味があるため、図の直接入力では始めない。
const record = [
  'Qa1 Qh8 Bh1 Pb1 Rg8 Ra2 Rh7 Rb8 Bc7 Pa7',
  'Pb7 Pa6 Pa5 Pb6 Pc8 Na8 Pb5 Nc6 Kh8 Kg7',
  'Pc5 Ba4 Pf6 Bd7 Ne6 Pe8 - Pd8 - Pd5',
  'Pc4 Pc3 Nb3 Pa3 Pc2 Pc1 - Pe5 Pe4 Pf7',
  'Pf8 Pe3 Pd4 Pd3 Pe2 Pe1 Pd6 Pe7 Pb4 Pg5',
  'Pg6 Ph6 Pf5 Pf4 Ph5 Pg4 Pg3 Ph2 Ph3 Ph4',
].join(' ').split(' ');

export function startAt60() {
  let s = newGame('go', BETA1_ID);
  for (const [i,move] of record.entries()) {
    s = playTurn(s, move === '-' ? { type:'pass' }
      : { type:'place', kind:move[0] as Kind, at:parseSquare(move.slice(1)) }, i===19 ? 'reversi' : undefined);
  }
  return s;
}
