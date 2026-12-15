import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  BETA1_ID, EVEN3_ID, MODES, countOnBoard, hasChange, isMatchEdition, legalMoves, newGame,
  phasePly, type GameState,
} from '@three-rules/engine';
import { compareFrom, example, options, samples, windows } from '../src/study/even';
import { notation, preview, token } from '../src/study/study-move';

function move(s:GameState,text:string) {
  return preview(s,legalMoves(s).find(x=>notation(token(x))===text)!);
}

describe('同じ盤からβ1とE3を指す',()=>{
  test('3開始からの実戦で切り返せる手だけが増える。棋譜と権利を保つ',()=>{
    expect(isMatchEdition(EVEN3_ID)).toBe(false);
    const doc=JSON.parse(readFileSync(new URL('../../../ai/reports/frontier-next/transfer-e3-a50.json',import.meta.url),'utf8'));
    for (const [i,item] of samples.entries()) {
      expect(doc.sources).toContain(item.id);
      const {beta,e3}=compareFrom(example(i));
      expect(e3).toEqual({...beta,edition:EVEN3_ID});
      expect(beta.edition).toBe(BETA1_ID);
      expect(phasePly(beta)).toBe(2);
      expect(windows([beta,e3])).toEqual([beta]);
      expect(hasChange(e3)).toBe(true);
      expect(options(beta).turns).toEqual([]);
      expect(legalMoves(e3)).toHaveLength([20,33,34][i]!);
      expect(options(e3).turns).toHaveLength([16,21,30][i]!);
      expect(options(e3).pass).toBe(i===2);
      expect(options(e3).turns.map(token)).toContain(item.turn);
      const play=move(e3,notation(item.turn));
      expect(play.fire?.modes).toHaveLength(3);
      expect(play.stay).toEqual({...move(beta,notation(item.turn)).stay,edition:EVEN3_ID});
      expect(windows([play.stay,play.fire!])).toHaveLength(0);
    }
  });

  test('返し過ぎる手と3手で勝つ手',()=>{
    const {beta,e3}=compareFrom(example(0));
    expect(move(beta,'Kb4').fire).toBeUndefined();
    const ok=move(e3,'Kb4').fire!;
    expect(ok.log.at(-1)!.change?.crown?.kings).toEqual({W:42,B:25});
    expect(countOnBoard(ok.board,'B')).toBe(6);
    expect(countOnBoard(ok.board,'W')).toBe(7);
    const tooMuch=move(e3,'Kc8');
    expect(tooMuch.fire).toBeUndefined();
    expect(countOnBoard(tooMuch.stay.board,'B')).toBe(7);
    expect(countOnBoard(tooMuch.stay.board,'W')).toBe(6);
    expect(legalMoves(ok).map(m=>notation(token(m)))).toEqual(['c6–b7']);
    expect(move(move(ok,'c6–b7').stay,'d6–c7').stay.result).toMatchObject({winner:'B',reason:'checkmate'});
  });

  test('初期配置では同条件。通常対局、別の試案を読み替えない',()=>{
    MODES.forEach((m,i)=>{
      const {beta,e3}=compareFrom(example(3+i));
      expect(e3).toEqual(newGame(m,EVEN3_ID));
      expect(options(beta)).toEqual(options(e3));
      expect(()=>compareFrom(e3)).toThrow();
      expect(()=>compareFrom(newGame(m))).toThrow();
    });
    expect(()=>example(6)).toThrow();
  });
});
