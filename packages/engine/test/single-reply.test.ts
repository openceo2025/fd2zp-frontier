import { describe,expect,it } from 'vitest';
import {
  SINGLE3_ID, BETA1_ID, newGame, applyMove, playTurn, phasePly, legalMoves, declareChange, singleReply,
  isMatchEdition, declineChange, countOnBoard, type Edition, type Kind,
} from '../src';
import { PASS, place } from './helpers';

function fromGo(moves:string, reply:string, id:Edition=SINGLE3_ID) {
  let s=newGame('go',id);
  const steps=moves.split(' ');
  for (const [i,a] of steps.entries()) {
    s=playTurn(s,place(a.slice(1),a[0] as Kind),i===steps.length-1?'reversi':undefined);
  }
  for (const a of reply.split(' ').filter(Boolean))s=playTurn(s,place(a.slice(1),a[0] as Kind));
  return s;
}
const entry='Rd5 Qa8 Qd6 Rc6 Rc5 Pa7 Bb6 Pc7 Pa6 Pb5';

describe('研究用の1枚返し',()=>{
  it('実戦の選択肢に入れず、最初の種目とリバーシへ移った直後の手は変えない',()=>{
    expect(isMatchEdition(SINGLE3_ID)).toBe(false);
    const a=fromGo(entry,'');
    expect(phasePly(a)).toBe(0);
    for (const m of legalMoves(a))expect(applyMove(a,m).stage).toBe('move');
    const s=newGame('reversi',SINGLE3_ID);
    for(const m of legalMoves(s))expect(applyMove(s,m).stage).toBe('move');
  });
  it('1枚返した手だけ、待ち手数と王の最低枚数の両方を免除する',()=>{
    const s=fromGo(entry,'Na5 Na4');
    const a=applyMove(s,place('b4','K'));
    expect(phasePly(a)).toBe(3);
    expect(a.log.at(-1)?.flipped).toHaveLength(1);
    expect(singleReply(a)).toBe(true);
    expect(countOnBoard(a.board,a.turn)).toBeLessThan(13);
    expect(declareChange(a,'chess').mode).toBe('chess');
    expect(singleReply(declineChange(a))).toBe(false);
    const b=applyMove(s,place('c8','K'));
    expect(b.log.at(-1)?.flipped).toHaveLength(2);
    expect(b.stage).toBe('move');
    expect(applyMove(fromGo(entry,'Na5 Na4',BETA1_ID),place('b4','K')).stage).toBe('move');
  });
  it('相手の直前の手やパスでは解禁しない',()=>{
    const s=fromGo('Rd4 Qa8 Rf4 Bh8 Qg4 Ba1 Nb2 Ng5 Nh5 Nb1 Pa3 Pc2 Pa2 Pb4','Bf5 Ra4 Kd2 Rc1');
    expect(legalMoves(s)).toEqual([PASS]);
    expect(applyMove(s,PASS).stage).toBe('move');
  });
});
