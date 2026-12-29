import { test, expect } from 'vitest';
import {
  BETA1_ID, STUDY3_ID, MODES, legalMoves, newGame, parseSquare, playTurn,
  type GameState, type Mode, type Move,
} from '@three-rules/engine';
import { finished, followOne, identical, mateAfterSwitch, playable, score, startOne, STOP, verdict } from '../src/study/one';
import { replayTrial, review } from '../src/study/review';
import { token, preview } from '../src/study/study-move';
import { perform } from '../src/study/read';
import samples from '../src/study/frontier-b1.json';
import actual from '../../../ai/reports/frontier-next/one-lines.json';

const pass:Move={type:'pass'};
const first:Move={type:'move',from:parseSquare('e2'),to:parseSquare('e4')};
const noop=()=>{};
const signal=new AbortController().signal;
const example=(i:number)=>{
  const d=samples.cases[i]!;
  return d.before.slice(0,-1).reduce(perform,newGame(d.start as Mode,BETA1_ID));
};
function advance(s:GameState, m:(number|null)[]) {
  const move=legalMoves(s).find(a=>token(a)===m[0])!;
  return playTurn(s,move,m[1]===null?undefined:MODES[m[1]!]);
}

test('正式版と旧版の6局面を使える。研究専用・手数上限・終局済みを除く',()=>{
  for (let i=0;i<6;i++)expect(playable(example(i))).toBe(true);
  const s=newGame('go',BETA1_ID);
  expect(playable(newGame('go'))).toBe(true);
  expect(playable({...s,edition:undefined})).toBe(false);
  expect(playable(newGame('go',STUDY3_ID))).toBe(false);
  expect(playable({...s,log:Array(STOP)})).toBe(false);
  const played=playTurn(playTurn(s,pass),pass);
  expect(playable(played)).toBe(false);
  const turns=played.log.map(a=>({move:a.move}));
  expect(review(played,'B',turns)).toBeNull();
  expect(replayTrial(played,'B',turns)?.actual).toHaveLength(3);
  expect(replayTrial(s,'B',turns)).toBeNull();
  expect(replayTrial(played,'B',[{move:first}])).toBeNull();
  expect(()=>startOne(s,pass,true)).toThrow();
});

test('着手が同じでも変更と温存は別。切ると終局が早い枝も元の棋譜を壊さずに比較',async()=>{
  const s=newGame('chess',BETA1_ID), copy=structuredClone(s);
  const choice=preview(s,first);
  expect(choice.fire?.mode).toBe('go');
  const both=startOne(s,first,true);
  const result=await followOne(both,5,signal,async q=>playTurn(q,
    !q.log.length?first:q.mode==='go'?pass:legalMoves(q)[0]!),noop);
  expect(identical(result)).toBe(false);
  expect(result.you).toHaveLength(4);
  expect(result.ai).toHaveLength(6);
  expect(score(result.ai,s.turn)).toBeNull();
  expect(verdict(result)).toBeNull();
  expect(finished(result)).toBe(false);
  expect(s).toEqual(copy);
  expect(both.ai).toHaveLength(1);
});

test('一致した場合は片方の棋譜だけでよく、2人分として余計な計算をしない',async()=>{
  const game=newGame('go',BETA1_ID);
  let calls=0;
  const p=await followOne(startOne(game,pass,false),5,signal,async q=>{calls++;return playTurn(q,pass)},noop);
  expect(calls).toBe(2);
  expect(identical(p)).toBe(true);
  expect(p.ai).toBe(p.you);
  expect(finished(p)).toBe(true);
  expect(verdict(p)).toBe('tie');
});

test('中断を指示した後から来た応手は使わない。観測した最初の手は再開後も共通',async()=>{
  const s=newGame('chess',BETA1_ID);
  const pair=startOne(s,first,true);
  const ctrl=new AbortController();
  let last=pair;
  await expect(followOne(pair,5,ctrl.signal,async q=>{
    if (!q.log.length)return playTurn(q,first);
    ctrl.abort();
    return playTurn(q,legalMoves(q)[0]!);
  },p=>{ last=p })).rejects.toThrow();
  expect(last.ai).toHaveLength(2);
  expect(last.you).toHaveLength(2);
  await followOne(last,2,signal,async q=>{
    expect(q.log.length).toBeGreaterThan(0);
    return playTurn(q,legalMoves(q)[0]!);
  },noop);
  await expect(followOne(pair,5,signal,async q=>q,noop)).rejects.toThrow('Invalid continuation');
});

test('駒種だけ違う手をまとめない。400手を超えたら止め、途中局に得点を付けない',async()=>{
  const s=newGame('go',BETA1_ID);
  const p=startOne(s,{type:'place',kind:'Q',at:12},false);
  const q=await followOne(p,1,signal,async s=>playTurn(s,{type:'place',kind:'P',at:12}),noop);
  expect(identical(q)).toBe(false);
  const tail={...q.you[1]!,log:Array(STOP)};
  const stopped={you:[s,tail],ai:[s,tail]};
  expect(finished(stopped)).toBe(true);
  expect(verdict(stopped)).toBeNull();
  expect(await followOne(stopped,STOP,signal,async()=>{throw Error('不要')},noop)).toBe(stopped);
});

test('全72手順をWeb側で再生。A50の負けを白の全ての受けに勝てる詰みに変える',async()=>{
  for(const model of Object.values(actual))for(const depth of Object.values(model))for(const r of depth) {
    const root=example(r.index-1);
    for(const path of r.lines) {
      let frame=root;
      for(const m of path.moves)frame=advance(frame,m);
      expect(frame.result?.reason).toBe(path.reason);
      expect(score([frame],root.turn)).toBe(path.score);
    }
  }
  const s=example(2);
  const paths=actual.a50['64'][2]!.lines;
  const nc2=legalMoves(s).find(m=>token(m)===33034)!;
  const think=async(q:GameState)=>{
    const route=!q.log[s.log.length]||q.log[s.log.length]!.change?0:2;
    return advance(q,paths[route]!.moves[q.log.length-s.log.length]!);
  };
  const p=await followOne(startOne(s,nc2,false),5,signal,think,noop);
  expect(verdict(p)).toBeNull();
  const q=await followOne(p,STOP,signal,think,noop);
  expect(verdict(q)).toBe('you');
  expect(score(q.you,'B')).toBe(1);
  expect(score(q.ai,'B')).toBe(0);
  expect(mateAfterSwitch(q.ai)).toBeNull();
  const proof=mateAfterSwitch(q.you)!;
  expect(proof.index).toBe(9);
  expect(proof.branches).toHaveLength(2);
  expect(proof.branches.filter(b=>b.actual)).toHaveLength(1);
  for(const branch of proof.branches)expect(branch.finish.result?.winner).toBe('B');
});
