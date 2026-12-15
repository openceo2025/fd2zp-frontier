import { describe, expect, test } from 'vitest';
import { declineChange, inCheck, legalMoves, playTurn, type GameState } from '@three-rules/engine';
import cues from '../src/study/cue-cases.json';
import { compareTwins, lastPuzzle, replayTwin } from '../src/study/kind-pair';
import { compareWins, decisions } from '../src/study/short-win';
import { notation, token } from '../src/study/study-move';
import data from '../src/study/kind-pair.json';

describe('駒の違いを読む',()=>{
  test.each([0,1,2])('組 %i は置くマスと色と最後の一手が同じ。最善の宣言は逆',i=>{
    const {twins,different,swaps,ply}=compareTwins(data[i]!);
    expect(different).toEqual([[51],[51,63],[17,28]][i]);
    expect(swaps).toEqual([[2,6],[22,38],[7,17]][i]);
    expect(ply).toBe(i===0?74:65);
    const stable=(x:GameState)=>[x.board.map(p=>p?.color),x.turn,x.modes,x.log.length,x.removed];
    expect(twins[1]!.frames.map(stable)).toEqual(twins[0]!.frames.map(stable));
    expect(twins[0]!.s.reserves).toEqual(twins[1]!.s.reserves);
    for (const {s,frames,chess,change,calls} of twins) {
      expect(frames[ply-1]!.stage).toBe('move');
      expect(s.log[ply-1]).toEqual(twins[0]!.s.log[ply-1]);
      const r=compareWins({change:chess,keep:declineChange(s)},()=>{});
      for (const key of decisions) {
        expect(r[key].win).toBeDefined();
        expect(r[key].win!.by===s.turn).toBe((key==='change')===change);
        expect(r[key].win!.plies).toBeLessThanOrEqual(4);
      }
      expect(calls).toEqual(Array(2).fill(Array(3).fill(change)));
    }
  });
  test('白のPf8から黒Pe7→チェス。ナイトに昇格する3手だけが即詰み',()=>{
    const {twins}=compareTwins(data[1]!);
    const {frame,mates}=lastPuzzle(twins.find(x=>!x.change)!.s);
    expect(frame.turn).toBe('B');
    expect(mates.map(m=>notation(token(m))).sort()).toEqual(['d2–c1=N','f2–g1=N','h2–g1=N']);
    const ai=legalMoves(frame).find(m=>token(m)===1436)!;
    expect(playTurn(frame,ai).result).toBeNull();
  });
  test('盤の違いがない対、向きが同じ対を拒否',()=>{
    const [a,b]=data[0]!;
    expect(()=>compareTwins([a!,{...b!,line:a!.line}])).toThrow();
    expect(()=>compareTwins([a!,a!])).toThrow();
  });
});

describe('王手と切り札',()=>{
  test.each([0,1,2,3])('組 %i は同じ王手有無でも正解が反転する',i=>{
    const pair=cues[i]!;
    expect(pair[0]!.change).toBe(!pair[1]!.change);
    for (const raw of pair) {
      const {chess,s,frames}=replayTwin(raw);
      expect(frames[s.log.length-1]!.stage).toBe('move');
      expect(inCheck(chess)).toBe(i!==1);
      if (i!==2) expect(legalMoves(chess)).toHaveLength(i===1?25:1);
      const r=compareWins({change:chess,keep:declineChange(s)},()=>{},60000,30000);
      for (const key of decisions) {
        expect(r[key].win).toBeDefined();
        expect(r[key].win!.by===s.turn).toBe((key==='change')===raw.change);
      }
    }
  },15000);
  test('第6問の二枚の盤は、同じ対局で2手隔てた手番',()=>{
    const [a,b]=cues[2]!;
    expect(b!.line).toEqual([...a!.line,0xc001,33139,33142]);
    expect(replayTwin(a!).s.log).toHaveLength(69);
  });
  test('第1問のd7が王なら、e8を黒王にする案は最初から詰んでいる',()=>{
    const {twins}=compareTwins(data[0]!);
    const {s,chess}=twins[0]!;
    expect(chess.board[51]!.kind).toBe('P');
    expect(chess.board[59]!.kind).toBe('K');
    const board=chess.board.slice();
    board[59]=s.board[59]!;
    board[60]={...board[60]!,kind:'K'};
    const mated={...chess,board};
    expect(inCheck(mated)).toBe(true);
    expect(legalMoves(mated)).toHaveLength(0);
    expect(legalMoves(twins[1]!.chess).map(m=>notation(token(m)))).toEqual(['d8–f7']);
  });
});
