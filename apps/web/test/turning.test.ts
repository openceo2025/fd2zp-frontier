import { describe,expect,it } from 'vitest';
import { applyMove,declareChange,legalMoves,squareName,EVEN3_ID,SINGLE3_ID,phasePly } from '@three-rules/engine';
import { token } from '../src/study/study-move';
import { completed,computerLine,example,line,readThrough,steps,tales,trail } from '../src/study/turning';

describe('1枚返しと枚数の5手詰め',()=>{
  it('2種目の最初から全ての初手と黒の2手目・4手目、成り分けを含む詰みを検査する',()=>{
    for(const q of tales){
      const root=steps(q);
      expect(root.turn).toBe('W');
      expect(phasePly(root)).toBe(0);
      const initial=legalMoves(root).map(token);
      expect(initial.sort()).toEqual([q.first,...q.wrong.map(([m])=>m)].sort());
      const responses=legalMoves(applyMove(root,legalMoves(root).find(m=>token(m)===q.first)!)).map(token);
      expect(responses.sort()).toEqual(q.replies.map(b=>b.answer).sort());
      for (const [m,b] of q.wrong){
        const blocked=line(q,{first:m,b:0,d:0},root);
        expect(blocked.stage).toBe('denied');
        expect(token(blocked.here.log.at(-1)!.move)).toBe(b);
        for(const play of legalMoves(blocked.here)){
          const c=applyMove(blocked.here,play);
          if(c.stage!=='change') continue;
          const next=declareChange(c,'chess');
          expect(legalMoves(next).some(move=>{
            const reply=applyMove(next,move);
            return !legalMoves(reply).some(e=>applyMove(reply,e).result?.winner==='W');
          })).toBe(true);
        }
      }
      for (const [i,b] of q.replies.entries()){
        for(const c of b.attacks){
          const done=new Set<string>();
          for(const [k,d] of c.mates.entries()){
            const play=example(q,i,c.put,k);
            const answer=line(q,play,root);
            expect(answer.stage).toBe('won');
            const board=answer.frames[3]!;
            expect(board.mode).toBe('chess');
            expect(legalMoves(board).map(token).sort()).toEqual(c.mates.map(z=>z.reply).sort());
            const after=answer.frames[4]!;
            const wins=legalMoves(after).filter(m=>applyMove(after,m).result?.winner==='W');
            expect(wins.map(token).sort()).toEqual(d.ends.slice().sort());
            expect(readThrough(b,done)).toBe(false);
            done.add(completed(q,play));
            for (const last of d.ends){
              const mate=line(q,{...play,last},root).here;
              expect(mate.result?.reason).toBe('checkmate');
              const story=trail(mate);
              expect(story.at(-1)?.state.board).toEqual(mate.board);
              expect(new Set(story.map(n=>n.piece.id)).size).toBe(1);
            }
          }
          expect(readThrough(b,done)).toBe(true);
        }
      }
    }
  });
  it('第1手の黒クイーンが46手目に白になり、50手目にf7へ',()=>{
    const q=tales[0]!;
    const f=line(q,example(q));
    expect(trail(f.here).map(v=>[v.state.log.length,v.piece.color,v.piece.kind,squareName(v.at)])).toEqual([
      [1,'B','Q','d5'],[45,'B','Q','d5'],[46,'W','Q','d5'],[48,'W','Q','d5'],[50,'W','Q','f7']]);
    expect(f.frames[3]!.log.at(-1)?.flipped).toHaveLength(1);
    const wrong=computerLine(q)!;
    expect(line(q,wrong).stage).toBe('missed');
    expect(line(q,{...wrong,last:undefined}).stage).toBe('fifth');
    expect(line(q,{...wrong,last:example(q).last}).stage).toBe('won');
    expect(computerLine(tales[1]!)).toBeUndefined();
  });
  it('2つの研究盤のルールを取り違えると、それぞれの3手目の筋は一つ以上成立しない',()=>{
    for(const [j,q] of tales.entries()){
      const alt=steps(q,j?SINGLE3_ID:EVEN3_ID);
      expect(q.replies.some((b,i)=>b.attacks.every(c=>{
        const v=line(q,{first:q.first,b:i,d:0},alt);
        const s=applyMove(v.here,legalMoves(v.here).find(m=>token(m)===c.put)!);
        return s.stage!=='change';
      }))).toBe(true);
    }
  });
});
