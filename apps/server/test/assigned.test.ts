import { test,expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rmSync } from 'node:fs';
import { OFFICIAL_ID,MODES,type Mode } from '@three-rules/engine';
import { parseClientMessage } from '@three-rules/protocol';
import { betaSummary, matchedStarts, reversePairs, type Row } from '../src/beta-summary';
import { assignedScores, margin } from '../src/assigned';
import { Store } from '../src/store';

const tc={base:300000,inc:5000,byo:0};
function row(m:Mode,i:number,s:number,abandoned=false):Row {
  const first=m==='chess'?'W':'B',second=first==='W'?'B':'W';
  const result={mode:m,winner:s===.5?null:s?first:second,reason:s===.5?'agreement':'resign'} as const;
  return {at:i,seats:{W:85,B:74},game:{modes:[m],result,turns:[],edition:OFFICIAL_ID},replies:{},
    time:{assigned:true,autoStart:false,movesMs:[],elapsedMs:2000,tc,seek:true,abandoned}};
}
const book=MODES.map(start=>({edition:OFFICIAL_ID,start,n:2}));

test('開始と先後の抽選に両者の申込みが必要。申込みから種目を指定できない',()=>{
  const msg={t:'betaAgain',at:83,style:'assign'};
  expect(parseClientMessage(JSON.stringify({...msg,start:'chess'}))).toEqual(msg);
  expect(parseClientMessage(JSON.stringify({...msg,style:'random'}))).toBeNull();
  expect(parseClientMessage(JSON.stringify({...msg,at:-1}))).toBeNull();
});

test('割付母数、打切りの両端、先手色と引分、自由選択・先後交替からの除外',()=>{
  const rows=[row('chess',1,1),row('chess',2,1,true),row('go',3,0),row('go',4,.5),row('reversi',5,.5)];
  const d=assignedScores(rows,book);
  expect(d).toMatchObject({allocated:6,recorded:5,unknown:1});
  expect(d.all.byStart.map(s=>s.first)).toEqual([1,.25,.5]);
  expect(d.all.byStart.map(s=>s.observed)).toEqual([{lo:1,hi:1},{lo:.25,hi:.25},{lo:.25,hi:.75}]);
  expect(d.all.observedGap).toEqual({minPoints:75,maxPoints:75});
  expect(d.withoutTimeoutOrDisconnect.observedGap).toEqual({minPoints:25,maxPoints:75});
  expect(d.all.confidenceGap).toEqual({minPoints:0,maxPoints:100});
  expect(d.all.comparisons[0]!.center).toEqual({lo:.75,hi:.75});
  expect(matchedStarts(rows).eligibleGames).toBe(0);
  const b=row('chess',10,1);
  b.time.assigned=undefined;b.time.reverseOf=1;b.seats={W:74,B:85};
  expect(reversePairs([...rows,b])).toMatchObject({complete:0,omitted:{continuation:1}});
  rows[0]!.time.autoStart=true;
  expect(()=>assignedScores(rows,book)).toThrow();
});

test('割付の偏り、開始なし、測定不足と見直し幅',()=>{
  const d=assignedScores([row('chess',1,1),row('go',2,0)],book.slice(0,2));
  expect(d.all.byStart[0]!.center).toEqual({lo:.5,hi:1.25});
  expect(d.all.byStart[2]!.first).toBeNull();
  expect(d.all.byStart[2]!.observed).toBeNull();
  expect(d.all.observedGap).toBeNull();
  expect(assignedScores([],[]).all.confidenceGap).toBeNull();
  expect(()=>assignedScores([row('go',1,1)],[])).toThrow();
  expect(()=>assignedScores([],book.concat(book))).toThrow();
  expect(margin(0)).toBeNull();
  const n=50000,r=margin(n)!,v=n*9/4,rho=2250;
  expect(Math.sqrt(rho/(rho+v))*Math.exp((n*r)**2/(2*(rho+v)))).toBeCloseTo(120,8);
  expect(margin(n*2)!).toBeLessThan(r);
});

test('割付しかない場合と以前の読み取り専用DB。個人・時刻・対局コードは持たない',()=>{
  const path=join(tmpdir(),`frontier-assigned-${process.pid}-${Date.now()}.db`);
  const db=new Store(path);
  try {
    db.assignBeta(OFFICIAL_ID,'go');db.assignBeta(OFFICIAL_ID,'go');
    expect(betaSummary(path)[OFFICIAL_ID]?.assignedScores).toMatchObject({allocated:2,recorded:0,unknown:2});
    const own=new DatabaseSync(path);
    try {
      const fields=own.prepare('PRAGMA table_info(beta_assignments)').all().map(q=>q.name);
      expect(fields).toEqual(['edition','start','n']);
      own.exec('DROP TABLE beta_assignments');
      expect(betaSummary(path)).toEqual({});
      expect(own.prepare("SELECT 1 FROM sqlite_schema WHERE name='beta_assignments'").get()).toBeUndefined();
    } finally { own.close(); }
  } finally {
    db.close();
    for (const end of ['', '-wal', '-shm']) rmSync(path+end,{force:true});
  }
});
