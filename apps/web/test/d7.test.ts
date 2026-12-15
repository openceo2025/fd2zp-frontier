import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { BETA1_ID, applyMove, legalMoves, squareName } from '@three-rules/engine';
import { choices, kingF6, make, moves, positions, winningEntry } from '../src/study/d7';
import { threats } from '../src/study/guard';
import { token } from '../src/study/study-move';

describe('A50が逃した受け',()=>{
  const path=positions();
  test('出典どおりに初手から詰みまで再現し、計測した選択肢を表示',()=>{
    const doc=JSON.parse(readFileSync(new URL('../../../ai/reports/frontier-next/d7.json',import.meta.url),'utf8'));
    expect(doc.game.entry.line).toEqual(moves.map((t,i)=>[t,i===25?0:null]));
    const a=doc.cases['25'].choices;
    for(const m of ['A50','B40'] as const)
      expect(choices[m]).toEqual([8,64,256].map(s=>a[m+'-'+s][0]));
    expect(choices.short).toEqual([2,3,5].map(d=>a['d'+d][0]));
    expect(path[0]?.edition).toBe(BETA1_ID);
    expect(path.at(-1)?.result).toMatchObject({winner:'W',reason:'checkmate'});
    const last=path[26]!.log.at(-1)!;
    expect(last.flipped).toHaveLength(6);
    expect(last.change?.crown?.kings).toEqual({W:51,B:53});
    expect(last.change?.crown?.retired.map(squareName)).toEqual(['a3']);
  });

  test('24手目はf6のPとKで色が一致。20応手を実際の3手探索で照合',()=>{
    const k=make(path[23]!,kingF6);
    const p=path[24]!;
    expect(k.board.map(x=>x?.color)).toEqual(p.board.map(x=>x?.color));
    expect(k.log.at(-1)?.flipped.map(squareName)).toEqual(['e5']);
    const a=legalMoves(p);
    expect(a).toHaveLength(10);
    expect(legalMoves(k)).toEqual(a);
    for (const m of a) {
      for (const root of [p,k]){
        const next=applyMove(root,m);
        expect(next.stage).toBe('move');
        const ref=winningEntry(token(m),root===k);
        const w=threats(next).wins.map(x=>token(x.entry.log.at(-1)!.move));
        expect(w).toEqual(ref==null?[]:[ref]);
      }
    }
    expect(a.filter(m=>winningEntry(token(m)))).toHaveLength(4);
  });

  test('白の変更4通り。詰む宣言、黒の応手、詰みの一手はそれぞれ一つ',()=>{
    const r=threats(path[25]!);
    expect(r.declarations).toBe(4);
    expect(r.wins).toHaveLength(1);
    expect(r.wins[0]!.entry.board).toEqual(path[26]!.board);
    expect(legalMoves(path[26]!).map(token)).toEqual([moves[26]]);
    expect(legalMoves(path[27]!).filter(m=>applyMove(path[27]!,m).result?.reason==='checkmate')
      .map(token)).toEqual([moves[27]]);
  });
});
