import { describe, expect, it } from 'vitest';
import {
  applyMove, BETA1_ID, changeOption, declareChange, declineChange, immediateReply,
  isMatchEdition, legalMoves, newGame, opensIn, phasePly, playTurn, REPLY_STUDY, STUDY3_ID,
  type Edition, type GameState,
} from '../src/index';
import { mv, PASS, place } from './helpers';

const [r,j,a,u]=REPLY_STUDY;
const prefix='d5 a4 g5 d4 a5 h4 a6 b5 b6 e5 a7 h5 b7 c6 c7 d6 d7 e6 b8 e7 c8 f8 d8 g8 e8'.split(' ');
function enter(edition:Edition) {
  const root=prefix.reduce<GameState>((s,t,i)=>playTurn(s,place(t,i<2?'K':'P')),newGame('go',edition));
  const ready=applyMove(root,place('a8'));
  expect(ready.log.at(-1)?.captured).toHaveLength(11);
  return declareChange(ready,'reversi');
}

describe('研究用の初手の切り返し',()=>{
  it('既存の版を保つ。研究用の版でネット対戦を再開しない',()=>{
    expect(isMatchEdition(BETA1_ID)).toBe(false);
    for (const id of [STUDY3_ID,...REPLY_STUDY,'unknown','toString']) expect(isMatchEdition(id)).toBe(false);
    const old=enter(BETA1_ID);
    expect(immediateReply(old)).toBe(false);
    expect(opensIn(old)).toBe(23);
    expect(legalMoves(old)).toHaveLength(25);
    for (const m of legalMoves(old)) expect(applyMove(old,m).stage).toBe('move');
  });

  it.each(REPLY_STUDY)('%sでは全25手で王を継いで切り返せる。見送れば通常に戻る',id=>{
    const s=enter(id);
    expect(immediateReply(s)).toBe(true);
    expect(opensIn(s)).toBe(0);
    const saved=JSON.stringify(s);
    expect(legalMoves(s)).toHaveLength(25);
    for (const m of legalMoves(s)) {
      const t=applyMove(s,m);
      expect(t.stage).toBe('change');
      expect(immediateReply(t)).toBe(true);
      const after=declareChange(t,'chess');
      expect(after.turn).toBe('W');
      expect(phasePly(after)).toBe(0);
      expect(after.result).toBeNull();
      expect(immediateReply(after)).toBe(false);
      expect(after.log.at(-1)?.change?.crown).toBeDefined();
      const hold=declineChange(t);
      expect(hold.turn).toBe('W');
      expect(phasePly(hold)).toBe(1);
      expect(opensIn(hold)).toBe(22);
      expect(immediateReply(hold)).toBe(false);
    }
    expect(JSON.stringify(s)).toBe(saved);
    const t=playTurn(playTurn(s,place('d3')),place('d2'));
    expect(legalMoves(t)).toEqual([PASS]);
    const p=applyMove(t,PASS);
    expect(p.stage).toBe('move');
    expect(immediateReply(p)).toBe(false);
    expect(playTurn(p,place('f5')).result?.winner).toBe('W');
  });

  it('Aだけは最初のチェスから囲碁への変更にも切り返せる形を求める',()=>{
    const first=mv('e2','e4');
    const strict=applyMove(newGame('chess',a),first);
    expect(strict.stage).toBe('move');
    expect(changeOption(strict,'W')).toMatchObject({available:false,reason:expect.stringMatching(/切り返せる/)});
    for(const id of [r,j,u]){
      const s=playTurn(newGame('chess',id),first,'go');
      expect(immediateReply(s)).toBe(id!==r);
      expect(opensIn(s)).toBe(id===r?23:0);
      expect(applyMove(s,PASS).stage).toBe('move');
    }
  });
});
