import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { BETA1_ID, MODES, legalMoves, newGame, playTurn, type GameState } from '@three-rules/engine';
import { deepen, initialReading } from '@three-rules/engine/reading';
import { assess, playExample, solution, spots } from '../src/study/spot';
import { notation, token, preview } from '../src/study/study-move';
import { shoreRoot } from '../src/study/shore';
import { findSwitchWins } from '../src/study/switch-search';

const name=(s:GameState)=>notation(token(s.log.at(-1)!.move));
describe('終局後の着手前から、宣言と3手勝ちを探す',()=>{
  test('白の探索だけを変えた初期配置からの実戦に一致する',()=>{
    const {games}=JSON.parse(readFileSync(new URL('../../../ai/reports/frontier-next/cold.json',import.meta.url),'utf8'));
    const a=playExample(64),b=playExample(256);
    for(const [i,game] of [a,b].entries()) {
      const row=games[i?21:3];
      expect(game.at(-1)!.log.map(e=>[token(e.move),e.change?MODES.indexOf(e.change.to):null])).toEqual(row.entry.line);
      expect(game.at(-1)!.result?.winner).toBe(i?'B':'W');
      expect(game.at(-1)!.result?.reason).toBe('checkmate');
    }
    expect(a[21]).toEqual(b[21]);
    expect([name(a[22]!),name(b[22]!)]).toEqual(['Rc2','Bc2']);
    expect(spots(a).some(x=>x.root.log.length===0)).toBe(true);
    expect(spots(a).some(x=>x.root.stage!=='move'||x.root.result)).toBe(false);
    expect(spots(a).find(x=>x.root.log.length===24)!.played).toEqual(a[25]!.log.at(-1));
  });

  test('両方の25手目。実戦の手を外しても、同じ1通りだけが勝つ',()=>{
    for (const {root,played} of spots().slice(0,2)) {
      const analysis=findSwitchWins(root);
      expect(analysis).toMatchObject({tested:54,options:54,switches:54});
      expect(analysis.wins).toHaveLength(1);
      expect(assess(root,analysis,token(played.move)).kind).toBe('other');
      const win=analysis.wins[0]!;
      expect(assess(root,analysis,token(win.move))).toEqual({kind:'win',index:0});
      expect(win.proof.moves).toHaveLength(1);
      const line=solution(root,win,0);
      expect(line.slice(1).map(name)).toEqual(['Rh4','h6–g5','h4–h5']);
      expect(line.at(-1)!.result).toMatchObject({reason:'checkmate',winner:'B'});
      expect(legalMoves(line[1]!)).toHaveLength(1);
    }
  });

  test('複数の勝ち筋と、3手では勝てない局面を区別する',()=>{
    const positive=spots()[2]!, negative=spots()[3]!;
    const a=findSwitchWins(positive.root);
    expect(a.wins.map(m=>notation(token(m.move)))).toEqual(['Rg4','Pg4','Rh5','Ph5']);
    expect(assess(positive.root,a,token(positive.played.move)).kind).toBe('win');
    for (const w of a.wins) {
      w.proof.moves.forEach((_,i)=>expect(solution(positive.root,w,i).at(-1)!.result?.winner).toBe('B'));
    }
    expect(findSwitchWins(negative.root)).toMatchObject({options:34,tested:34,wins:[]});
  });

  test('時間切れと件数上限を、勝ち筋の不存在にしない',()=>{
    const {root,played}=spots()[0]!;
    for(const result of [findSwitchWins(root,1),findSwitchWins(root,80000,()=>true)]) {
      expect(result.tested).toBe(0);
      expect(result.options).toBe(54);
      expect(assess(root,result,token(played.move)).kind).toBe('unknown');
      expect(assess(root,result,32927).kind).toBe('unknown');
    }
    expect(()=>findSwitchWins(playExample(256).at(-1)!)).toThrow();
    expect(spots([newGame('go',BETA1_ID)])).toEqual([]);
  });

  test('全開始の初手で端末の区切りと合法手の数を確認する',()=>{
    for(const mode of MODES) {
      const s=newGame(mode,BETA1_ID);
      const result=findSwitchWins(s);
      expect(result.tested).toBe(legalMoves(s).length);
      expect(result.wins).toHaveLength(0);
    }
  });

  test('反証例は着手・宣言とも合法。受けたあと、初手の側が次で勝てない',()=>{
    for (const root of [newGame('chess',BETA1_ID),shoreRoot(0),...spots().map(x=>x.root)]) {
      const analysis=findSwitchWins(root);
      expect(analysis.stops.length).toBeGreaterThan(0);
      expect(analysis.stops.length+analysis.wins.length).toEqual(analysis.switches);
      for (const {move,reply} of analysis.stops) {
        const switched=preview(root,move).fire!;
        const response=playTurn(switched,reply.move,reply.change);
        if (response.result) expect(response.result.winner).not.toBe(root.turn);
        else {
          const one=deepen(response,initialReading(),10000);
          expect(one.limited).toBeFalsy();
          expect(one.win?.by).not.toBe(root.turn);
        }
      }
    }
  });
});
