import { expect, it } from 'vitest';
import { canReadDiscs } from '@three-rules/engine/reading';
import { BETA1_ID, MODES, newGame, playTurn } from '@three-rules/engine';
import { discExample, discFrames, discProblem, finish, matches } from '../src/study/discs';
import { token } from '../src/study/study-move';
import bank from '../src/study/discs.json';

it('変更2回を含むβ1の16局。どの例も助けのある点とない点を含む',()=>{
  expect(new Set(bank.map(x=>x.number)).size).toBe(16);
  for(const [i,row] of bank.entries()) {
    const q=discExample(row);
    expect(q.trap).toBe(i>=8);
    expect(canReadDiscs(q.root)).toBe(true);
    expect(q.root.modes).toEqual(MODES);
    expect(q.root.edition).toBe(BETA1_ID);
    expect(q.answer.length).toBeGreaterThan(0);
    expect(q.answer.length).toBeLessThan(q.choices.length);
    expect(matches(q.answer,new Set(q.answer))).toBe(true);
    expect(matches(q.answer,new Set(q.choices.map(v=>v.at)))).toBe(false);
    expect(Object.keys(row.answers)).toHaveLength(9);
    for(const code of Object.values(row.answers)) {
      const c=q.choices.find(v=>v.at===((row.attack??code)&63))!;
      const j=row.attack==null?0:c.replies.findIndex(r=>r.at===(code&63));
      expect(j).toBeGreaterThanOrEqual(0);
      const frames=finish(q,c,j,code);
      expect(token(frames[q.trap?2:1]!.log.at(-1)!.move)).toBe(code);
      expect(frames.at(-1)?.result?.reason).toBe('reversiCount');
    }
  }
});

it('全ての着手と受けについて通常の着手から同じ終局石差を再現する',()=>{
  for(const item of bank){
    const q=discExample(item);
    for(const c of q.choices) {
      for(let j=0;j<Math.max(1,c.replies.length);j++){
        const line=finish(q,c,j);
        expect(discFrames(line)).toEqual(line.slice(0,-1));
        const v=c.replies[j]?.margin??c.margin;
        const end=line.at(-1)!;
        expect(end.result?.winner===q.root.turn).toBe(v>0);
        expect(end.result?.winner===null).toBe(v===0);
        const first=token(line[1]!.log.at(-1)!.move);
        const own=discProblem(q.root,undefined,first);
        if(item.only) {
          expect(own.answer).toHaveLength(q.choices.length);
          expect(q.trap).toBe(true);
        } else expect(own.answer).toEqual(q.answer);
      }
    }
  }
  const r=newGame('reversi',BETA1_ID);
  expect(discFrames([r,playTurn(r,{type:'place',at:19,kind:'P'})])).toEqual([]);
  expect(matches([],new Set())).toBe(true);
});
