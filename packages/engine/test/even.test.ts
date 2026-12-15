import { describe, expect, it } from 'vitest';
import {
  BETA1_ID, EVEN3_ID, applyMove, countOnBoard, declareChange, declineChange, evenReply,
  isMatchEdition, legalMoves, newGame, phasePly, playTurn, type Edition, type Kind,
} from '../src';
import { mv, PASS, place } from './helpers';

function replay(go:string, rev:string, edition: Edition=EVEN3_ID) {
  let s=newGame('go',edition);
  const moves=go.split(' ');
  for(const [i,m] of moves.entries()) {
    s=playTurn(s,place(m.slice(1),m[0] as Kind),i===moves.length-1?'reversi':undefined);
  }
  for (const m of rev.split(' ').filter(Boolean)) s=playTurn(s,place(m.slice(1),m[0] as Kind));
  return s;
}

describe('研究用、2回目の3手目から自分の駒数が相手以下',()=>{
  const setup='Rd5 Qa8 Rd6 Pc7 Qd7 Pe6 Bc6 Nh8 Pb6 Na7';

  it('旧版と研究用の版を分離し、変更後の初手は解禁しない',()=>{
    expect(isMatchEdition(EVEN3_ID)).toBe(false);
    const s=replay(setup,'');
    expect(phasePly(s)).toBe(0);
    for(const m of legalMoves(s))expect(applyMove(s,m).stage).not.toBe('change');
    expect(applyMove(replay(setup,'Nc8 Ba6',BETA1_ID),place('e5','K')).stage).toBe('move');
  });

  it('着手前の枚数では決まらない。同じ局面で、返す枚数で条件が分かれる',()=>{
    const s=replay('Rd5 Qa8 Qd6 Rc6 Rc5 Pa7 Bb6 Pc7 Pa6 Pb5','Na5 Na4');
    const small=applyMove(s,place('b4','K')),big=applyMove(s,place('c8','K'));
    expect(evenReply(s)).toBe(false);
    expect(small.stage).toBe('change');
    expect(evenReply(small)).toBe(true);
    expect(countOnBoard(big.board,s.turn)).toBe(7);
    expect(big.stage).toBe('move');
    expect(evenReply(declineChange(small))).toBe(false);
  });

  it('同数とパスも含む',()=>{
    const s=replay('Qa8 Rf5 Rh1 Re5 Rg1 Qd5 Ba1 Nd6 Ba7 Nb3 Pe6 Pc2 Pa2 Pa3 Pb4','Pb5 Na4 Kf6 Nd1');
    const t=applyMove(s,place('b2','B'));
    expect([countOnBoard(t.board,'B'),countOnBoard(t.board,'W')]).toEqual([10,10]);
    expect(evenReply(t)).toBe(true);
    const u=replay('Rd4 Qa8 Rf4 Bh8 Qg4 Ba1 Nb2 Ng5 Nh5 Nb1 Pa3 Pc2 Pa2 Pb4','Bf5 Ra4 Kd2 Rc1');
    expect(legalMoves(u)).toEqual([PASS]);
    expect(evenReply(applyMove(u,PASS))).toBe(true);
  });

  it('必要枚数の例外を宣言判定と継承の両方に適用する',()=>{
    const s=replay(setup,'Nc8 Ba6');
    const t=applyMove(s,place('e5','K'));
    expect(phasePly(t)).toBe(3);
    expect([countOnBoard(t.board,'B'),countOnBoard(t.board,'W')]).toEqual([6,7]);
    const chess=declareChange(t,'chess');
    expect(legalMoves(chess)).toEqual([mv('c6','b7')]);
    const end=playTurn(playTurn(chess,mv('c6','b7')),mv('d6','b6'));
    expect(end.result).toMatchObject({winner:'B',reason:'checkmate'});
    expect(evenReply(end)).toBe(false);
  });
});
