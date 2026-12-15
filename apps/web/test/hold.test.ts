import { expect, it } from 'vitest';
import { BETA1, legalMoves, playTurn } from '@three-rules/engine';
import { branch, choose, guide, make, record, solved, start } from '../src/study/hold';
import { token } from '../src/study/study-move';

it('g2で切ると白に2つの詰みがあり、温存したら白の2手に別々の勝ち筋がある',()=>{
  expect(record.trial).toEqual(BETA1);
  const {s,fire,hold}=start();
  expect(s.log.at(-1)!.text).toContain('g2');
  expect(fire.mode).toBe('chess');
  const mates=legalMoves(fire).filter(m=>playTurn(fire,m).result?.reason==='checkmate').map(token);
  expect(mates).toEqual(record.instant);
  expect(mates).toHaveLength(2);
  expect(legalMoves(hold).map(token)).toEqual(record.proof.map(q=>q.second));
  expect(record.proof).toHaveLength(2);
  const solutions=record.proof.map((_,i)=>guide(i));
  expect(solutions.map(r=>r.action.to)).toEqual([0,null]);
  expect(solutions.every(solved)).toBe(true);
  expect(solutions[0]!.action.move).toBe(solutions[1]!.action.move);
  const margins:number[]=[];
  let wins=0;
  record.proof.forEach((x,i)=>{
    const u=branch(hold,i,undefined,0).frames[1]!;
    expect(x.acts).toHaveLength(4);
    for(const m of legalMoves(u)){
      for(const cut of [false,true]){
        const attempt=choose(i,token(m),cut);
        const z=attempt.action;
        const next=make(u,z.move,cut);
        expect(legalMoves(next).map(token)).toEqual(z.replies.map(v=>v.move));
        for(const r of z.replies){
          const a=make(next,r.move);
          const endings=a.result?[]:legalMoves(a).filter(b=>playTurn(a,b).result?.winner==='B').map(token);
          expect(r.finishes).toEqual(endings);
          expect(r.won).toEqual(a.result?.winner==='B');
        }
        if(!z.won) {
          expect(branch(hold,i,attempt,0).stage).toBe('retry');
          expect(solved(attempt)).toBe(false);
          continue;
        }
        if(cut) {
          expect(solved(attempt)).toBe(false);
          expect(z.replies.length).toBe(3);
          z.replies.forEach((q,j)=>{
            expect(branch(hold,i,attempt,j).stage).toBe('mate');
            for(const n of q.finishes) {
              attempt.mates[q.move]=n;
              const line=branch(hold,i,attempt,j);
              expect(line.stage).toBe('finish');
              expect(line.frames.at(-1)!.result?.winner).toBe('B');
              ++wins;
            }
          });
        } else {
          const line=branch(hold,i,attempt,0);
          const {W,B}=line.frames.at(-1)!.result!.score!;
          margins.push(B-W);
        }
        expect(solved(attempt)).toBe(true);
      }
    }
  });
  expect(margins).toEqual([4]);
  expect(wins).toEqual(7);
});
