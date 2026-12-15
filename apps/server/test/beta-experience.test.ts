import { expect, test } from 'vitest';
import { discovery, optionsAndJoy, type Reaction } from '../src/beta-experience';

function report(surprise:number|null, clear:number|null, understood:number|null, remaining=5,
  uninterrupted=remaining):Reaction {
  return {role:'opponent', remaining, uninterrupted, vote:{ply:6,surprise,clear,understood}};
}

test('同じ席・同じ宣言での驚きと遅れて納得した時点を両方求める',()=>{
  const r=discovery([
    report(5,1,3),report(2,5,3),report(4,4,0),report(5,5,-1),
    report(4,5,3),report(5,4,6,7),report(3,null,3),report(4,null,3),
  ]);
  expect(r.surprisedAndUnderstood).toMatchObject({n:8,complete:6,yes:4});
  expect(r.after[0]!.surprisedThenUnderstood.yes).toBe(0);
  expect(r.after[1]).toMatchObject({h:3,instant:1,never:1,later:1,inWindow:5,eligible:8,
    surprisedThenUnderstood:{n:8,complete:6,yes:1,lower:1/8,upper:2/8,amongComplete:1/6}});
  expect(r.after[2]!.surprisedThenUnderstood.yes).toBe(1);
});

test('短い決着と、次の宣言や未回答を区別する',()=>{
  const r=discovery([report(4,5,1,1),report(5,5,2,6,2),
    {role:'actor',remaining:3,uninterrupted:3}]);
  expect(r.after[0]).toMatchObject({eligible:2,missing:1,shorter:1,nextChange:0,
    surprisedThenUnderstood:{yes:1,lower:.5,upper:1}});
  expect(r.after[1]).toMatchObject({eligible:1,missing:1,shorter:1,nextChange:1,
    surprisedThenUnderstood:{yes:0,lower:0,upper:1,amongComplete:null}});
  expect(r.after[2]).toMatchObject({eligible:0,shorter:2,nextChange:1,
    surprisedThenUnderstood:{lower:null,upper:null,amongComplete:null}});
});

test('最後に選べる手が少なくても楽しいケースも残す',()=>{
  const r=optionsAndJoy([{options:1,enjoyed:5},{options:4},{enjoyed:3},{options:4,enjoyed:4}]);
  expect(r.histogram[0]![4]).toBe(1);
  expect(r.histogram[3]![3]).toBe(1);
  expect(r.highBoth).toEqual({n:4,complete:2,missing:2,yes:1,amongComplete:.5,lower:.25,upper:.5});
});
