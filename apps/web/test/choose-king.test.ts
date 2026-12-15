import { describe,expect,it } from 'vitest';
import {
  BETA1_ID,GUARD_STUDY_ID,SINGLE3_ID,EVEN3_ID,isMatchEdition,tryQuietChange,applyMove,
  inCheck,legalMoves,phasePly,declareChange,squareName,
} from '@three-rules/engine';
import { readKings,kingCases,tryPosition,checkKingAnswer } from '../src/study/choose-king';
import { token,notation } from '../src/study/study-move';

describe('王を選ぶ',()=>{
  it('両方の王の全初手と、その次の全詰みを再生する',()=>{
    expect(isMatchEdition(GUARD_STUDY_ID)).toBe(false);
    expect(kingCases).toHaveLength(4);
    for(const row of kingCases){
      const q=readKings(row);
      expect(q.before.modes).toEqual(['go','reversi']);
      expect(phasePly(q.before)).toBe(3);
      expect(q.squares[0]).not.toBe(q.squares[1]);
      expect(tryQuietChange(q.before)).toEqual(q.boards[1]);
      expect(declareChange(q.before,'chess')).toEqual(q.boards[0]);
      for(const edition of [BETA1_ID,SINGLE3_ID,EVEN3_ID,undefined]){
        expect(tryQuietChange({...q.before,edition})).toBeNull();
      }
      expect(inCheck(q.boards[1],q.other)).toBe(false);
      for(const j of [0,1] as const){
        const s=q.boards[j],v=q.paths[j];
        expect(s.board.map(a=>a?.id)).toEqual(q.before.board.map(a=>a?.id));
        expect(s.board.map(a=>a?.color)).toEqual(q.before.board.map(a=>a?.color));
        expect(tryQuietChange(s)).toBeNull();
        expect(inCheck(s,q.other)).toBe(v.check);
        const replies=legalMoves(s);
        expect(v.lose.slice().sort()).toEqual(replies.filter(m=>applyMove(s,m).result?.winner===q.other)
          .map(token).sort());
        if(j===q.unsafe){
          expect(v.lose.length).toBeGreaterThan(0);
          continue;
        }
        expect(v.lose).toEqual([]);
        if(!q.responses.length){
          const continued=tryPosition(q,j,0);
          expect(continued.reply).toBe(q.paths[q.unsafe].lose[0]);
          expect(continued.position.result).toBeFalsy();
        }
        let forced=true;
        for (const m of replies){
          const u=applyMove(s,m);
          const ends=legalMoves(u).filter(r=>applyMove(u,r).result?.winner===q.actor);
          if(!ends.length)forced=false;
          if(!v.wins.length)continue;
          const index=v.wins.findIndex(a=>a[0]===token(m));
          const step=tryPosition(q,j,index);
          expect(step.position).toEqual(u);
          expect(ends.map(token).sort()).toEqual(step.mates.slice().sort());
          for(const e of ends)expect(checkKingAnswer(u,e,step.mates).ok).toBe(true);
        }
        expect(forced).toBe(!!v.wins.length);
      }
    }
  });
  it('69手目、f6–g7で詰むf8と、e4–f6で詰ませ返すg6',()=>{
    const q=readKings(kingCases[0]!);
    expect(q.before.log).toHaveLength(69);
    expect(q.squares.map(squareName)).toEqual(['f8','g6']);
    expect(q.responses).toHaveLength(11);
    const step=tryPosition(q,q.correct,q.preferred);
    expect(notation(step.reply!)).toBe('f6–g7');
    expect(q.paths[q.unsafe].lose).toContain(step.reply);
    expect(step.mates.map(notation)).toContain('e4–f6');
  });
  it('44手目で昇格先を取り違えてはいけない',()=>{
    const q=readKings(kingCases[1]!);
    const step=tryPosition(q,q.unsafe,0);
    expect(step.mates.map(notation)).toEqual(['e2–f1=N']);
    const moves=legalMoves(step.position).filter(m=>notation(token(m)).startsWith('e2–f1='));
    expect(moves).toHaveLength(4);
    for (const m of moves)expect(checkKingAnswer(step.position,m,step.mates).ok)
      .toBe(notation(token(m)).endsWith('N'));
  });
});
