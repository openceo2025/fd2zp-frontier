import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { MODES, legalMoves, playTurn, resign } from '@three-rules/engine';
import { codeFor, course, difference, opening, personal, reference } from '../src/study/course';
import { notation, token } from '../src/study/study-move';

describe('同じ序盤でAIに挑む',()=>{
  test('検証前に選んだ次の32盤の両席、両モデル、両予算を省略せず再生する',()=>{
    const data=JSON.parse(readFileSync(new URL('../../../ai/reports/frontier-next/short-cross.json',import.meta.url),'utf8'));
    const codes=course.map(x=>opening(x).board.map(p=>p?p.kind+p.color:'-').join(''));
    expect(new Set(codes).size).toBe(32);
    expect(course).toHaveLength(32);
    for (const [i,item] of course.entries()) {
      const s=opening(item);
      expect(Object.keys(item.games)).toHaveLength(8);
      const games=data.new.filter((q:{i:number})=>q.i===i+32);
      expect(games).toHaveLength(8);
      for (const g of games) {
        const record=item.games[codeFor(g.model,g.sims,g.seat?'W':'B')]!;
        const path=reference(s,record);
        const end=path.at(-1)!;
        const codes=end.log.map(e=>[token(e.move),e.change?MODES.indexOf(e.change.to):null]);
        expect(codes).toEqual([...data.boards[i+32].turns,...g.entry.line]);
        expect(path.length).toBe(record.ply-5);
        expect(g.rank).toBe(data.boards[i+32].rank);
      }
    }
  },45000);
  test('第1局で64回のA50を黒が35手で詰ませた手順。別の着手・宣言・投了も区別する',()=>{
    const item=course[0]!,start=opening(item);
    const row=item.games['A50-64-B']!;
    const game=reference(start,row).at(-1)!;
    expect(game.result).toMatchObject({reason:'checkmate',winner:'B'});
    expect(game.log).toHaveLength(35);
    const frames=personal(start,game);
    expect(frames[27]!.mode).toBe('chess');
    expect(difference(game.log,frames.at(-1)!.log)).toBeNull();
    const alt=game.log.map(e=>e.ply===33?{...e,change:undefined}:e);
    expect(difference(game.log,alt)).toBe(33);
    const pawn=legalMoves(start).find(m=>notation(token(m))==='Pg4')!;
    const finished=resign(playTurn(start,pawn),'W');
    expect(personal(start,finished).at(-1)!.result?.reason).toBe('resign');
    expect(difference(finished.log,game.log)).toBe(7);
    expect(difference(start.log,game.log)).toBeNull();
    expect(()=>reference(start,{...row,winner:0})).toThrow();
    expect(()=>reference(start,{...row,line:[-1]})).toThrow();
    expect(()=>opening({...item,start:[]})).toThrow();
  });
});
