import {describe,expect,it} from 'vitest';
import {
  isMatchEdition,legalMoves,playQuietKing,playTurn,opensIn,applyMove,MODES,
  type GameState, type Move,
} from '@three-rules/engine';
import {plans,positions,trialStart,variants} from '../src/study/trial-room';
import {notation,token} from '../src/study/study-move';
import {options} from '../src/study/even';

function choose(s:GameState,at:string):Move {
  return legalMoves(s).find(m=>notation(token(m))===at)!;
}

describe('試案で一局',()=>{
  it('開始3種、途中8局面。試案にはネット対局の受付を開かない',()=>{
    expect(isMatchEdition(variants.twin)).toBe(false);
    expect(isMatchEdition(variants.answer)).toBe(false);
    expect(isMatchEdition(variants.beta)).toBe(true);
    for(const plan of plans){
      for(const start of MODES) expect(trialStart(0,plan,start).mode).toBe(start);
      positions.forEach((p,i)=>{
        const go=()=>trialStart(i,plan,p.start);
        if(p.only && plan!==p.only) expect(go).toThrow();
        else {
          const s=go();
          expect(s.stage).toBe('move');
          expect(s.log).toHaveLength([0,68,1,5,16,15,33,3,18][i]!);
          expect(s.edition).toBe(variants[plan]);
          if(i===2 || i===3 || i===7){
            expect(s.turn).toBe('W');
            expect(legalMoves(s)).toHaveLength(i===2 ? 18 : i===7 ? 36 : 20);
          }
        }
      });
    }
    expect(()=>trialStart(-1,'beta','go')).toThrow();
  });
  it('両隅の王。c2の駒の種類で詰む側が変わる',()=>{
    const s=trialStart(8,'twin','go');
    expect(s.turn).toBe('B');
    expect(s.mode).toBe('reversi');
    const a=playTurn(s,choose(s,'Nc2'),'chess');
    expect(legalMoves(a).map(m=>notation(token(m)))).toEqual(['a1–b1']);
    const b=playTurn(a,choose(a,'a1–b1'));
    expect(a.board[11]).toMatchObject({kind:'P',color:'B'});
    expect(s.board[11]).toMatchObject({kind:'P',color:'W'});
    const mates=legalMoves(b).filter(m=>playTurn(b,m).result?.winner==='B').map(m=>notation(token(m)));
    expect(mates.sort()).toEqual(['c3–b2','d2–d1=Q','d2–d1=R','d2–e1=Q','d2–e1=R']);
    for(const other of ['Rc2','Bc2','Pc2']){
      const c=playTurn(s,choose(s,other),'chess');
      expect(playTurn(c,choose(c,'f3–g2')).result).toMatchObject({winner:'W',reason:'checkmate'});
    }
  });
  it('1枚返しのあと通常の王と別の王を確定でき、元の盤は上書きしない',()=>{
    for(const [i,mine,move] of [[1,'B','Pg4'],[6,'W','Pb5']] as const){
      const s=trialStart(i,'twin','go');
      const m=choose(s,move);
      const a=playTurn(s,m,'chess'), b=playQuietKing(s,m);
      const first=a.log.at(-1)!.change!.crown!, next=b.log.at(-1)!.change!.crown!;
      expect(first.alternate).toBeUndefined();
      expect(next.alternate).toBe(true);
      expect(s.turn).toBe(mine);
      expect(first.kings[mine]).not.toBe(next.kings[mine]);
      expect(first.kings[mine==='W'?'B':'W']!==next.kings[mine==='W'?'B':'W']).toBe(i===6);
      expect(b.turn).toBe(a.turn);
      expect(b.mode).toBe('chess');
      expect(s.log.at(-1)?.change).toBeUndefined();
      expect(s.board).toEqual(trialStart(i,'twin','go').board);
      for(const edition of [variants.answer,variants.beta]) {
        expect(()=>playQuietKing({...s,edition},m)).toThrow();
      }
    }
  });
  it('同じ4枚返し直後に3版で0・16・20手。通常の応答15とβ1では次の王を選べない',()=>{
    const a=trialStart(4,'answer','go');
    expect(a.log.at(-1)!.flipped).toHaveLength(4);
    expect(opensIn(a)).toBe(0);
    expect(options(a).turns).toHaveLength(20);
    expect(options(trialStart(4,'twin','go')).turns).toHaveLength(16);
    expect(options(trialStart(4,'beta','go')).turns).toHaveLength(0);
    const m=options(a).turns[0]!;
    expect(()=>playQuietKing(a,m)).toThrow();
    expect(playTurn(a,m,'chess').mode).toBe('chess');
    const b=trialStart(5,'answer','reversi');
    expect(b.log.at(-1)!.captured).toHaveLength(1);
    expect(opensIn(b)).toBe(0);
    expect(options(b).turns).toHaveLength(17);
    const stay=options(b).turns.find(m=>!applyMove(b,m).log.at(-1)?.captured.length)!;
    expect(opensIn(playTurn(b,stay))).toBeGreaterThan(0);
  });
});
