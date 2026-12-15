import { expect,test } from 'vitest';
import { parseSquare,playTurn,type Move } from '@three-rules/engine';
import { firstInGame,investigate,modelPick,points,shoreRoot,shoreTasks,tally } from '../src/study/shore';

test('8対局から、最初の機会とその続き。全着点を再検査し、全応手に3手以内の勝ちがある',()=>{
  expect(shoreTasks).toHaveLength(17);
  expect(new Set(shoreTasks.slice(0,firstInGame).map(t=>t.game)).size).toBe(8);
  let wins=0;
  for (const [i,t] of shoreTasks.entries()){
    expect(shoreTasks.findIndex(k=>k.game===t.game)).toBeLessThan(firstInGame);
    const s=shoreRoot(i);
    const forced=[];
    for(const at of points(s).keys()){
      const a=investigate(s,at);
      if(!a)continue;
      if(!a.forced){
        expect(a.replies[0]!.score).toBeLessThanOrEqual(0);
        continue;
      }
      forced.push(at);
      expect(a.replies.length).toBeGreaterThanOrEqual(5);
      expect(a.replies.length).toBe(points(a.into).size);
      for (const r of a.replies){
        const c=r.counters[0];
        if(!c)expect(r.state.result?.winner).toBe(s.turn);
        else if(!c.ends.length)expect(c.state.result?.winner).toBe(s.turn);
        else for(const e of c.ends)expect(e.state.result?.winner).toBe(s.turn);
      }
    }
    expect(forced).toEqual(t.answers);
    wins+=forced.length;
  }
  expect(wins).toBe(33);
},60000);

test('白で囲碁を打って、黒の5マス全てに同じ一手で勝てる',()=>{
  const a=investigate(shoreRoot(0),parseSquare('b2'))!;
  expect(a.forced).toBe(true);
  expect(a.replies.length).toBe(5);
  for(const r of a.replies){
    const response=r.counters.find(c=>c.at===parseSquare('e6'))!;
    expect(response.score).toBe(1);
    expect(response.ends.length).toBeGreaterThan(0);
    for(const e of response.ends)expect(tally(e.state)).toEqual({B:11,W:12,empty:41});
  }
});

test('配信AIには元の着手までしか渡さない。記録された全102着手が合法',()=>{
  for(const i of shoreTasks.keys()){
    const s=shoreRoot(i);
    for(const model of ['a50','b40'] as const){
      for(const reads of ['8','64','256'] as const){
        const pick=modelPick(i,model,reads);
        const m:Move=pick.move;
        const state=playTurn(s,m,pick.fire?'reversi':undefined);
        expect(state.mode).toBe(pick.fire?'reversi':'go');
        expect(pick.hit).toBe(false);
      }
    }
  }
});
