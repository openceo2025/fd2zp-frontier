import { expect, it } from 'vitest';
import { BETA1_ID, isMatchEdition, legalMoves, newGame, playTurn } from '@three-rules/engine';
import { edition, fortress, opening, replay } from '../src/study/fortress';
import { perform } from '../src/study/read';
import { token } from '../src/study/study-move';

it('白a8を再現して黒が選べる5地点・5種類の切り返しを試す',()=>{
  expect(isMatchEdition(edition)).toBe(false);
  const frames=opening();
  const root=frames.at(-1)!;
  expect(root.log.at(-1)?.captured.length).toBe(11);
  expect(root.log.at(-1)?.text).toContain('a8');
  expect(frames[25]?.mode).toBe('go');
  const beta=fortress.opening.reduce(perform,newGame('go',BETA1_ID));
  expect(root.board).toEqual(beta.board);
  expect(new Set(legalMoves(root).map(token))).toEqual(new Set(fortress.rows.map(r=>r.token)));
  expect(fortress.rows.length).toBe(25);
  let count=0;
  for(const r of fortress.rows){
    const wait=replay(root,r,null);
    const move=legalMoves(beta).find(m=>token(m)===r.token)!;
    expect(()=>playTurn(beta,move,'chess')).toThrow();
    expect(wait.at(-1)?.result?.winner).toBe('W');
    expect(wait.at(-1)?.result?.mode).toBe('reversi');
    expect(wait.at(-1)?.board.filter(p=>p?.color==='B')).toEqual([]);
    expect(wait.length).toBeLessThanOrEqual(4);
    for(const i of [0,1,2]){
      const line=replay(root,r,i);
      expect(line[0]?.turn).toBe('W');
      expect(line[0]?.modes).toEqual(['go','reversi','chess']);
      expect(line.at(-1)?.result?.mode).toBe('chess');
      count+=line.length-1;
    }
  }
  expect(count).toBe(1762);
},12000);
