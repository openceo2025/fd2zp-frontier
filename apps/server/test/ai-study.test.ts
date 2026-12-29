import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { OFFICIAL_ID, MODES, KINDS, parseSquare } from '@three-rules/engine';
import { AI_STUDY_LIMIT, MAX_TICKS, parseClientMessage, packStudyTurn, unpackStudy, type AiStudy, type StudyTurn } from '@three-rules/protocol';
import { Store } from '../src/store';
import { replayAiStudy } from '../src/ai-study';
import { analyzeAi } from '../src/ai-evidence';
import { betaSummary } from '../src/beta-summary';

const pass = packStudyTurn({move:{type:'pass'},ticks:10});
const change = packStudyTurn({move:{type:'move',from:parseSquare('e2'),to:parseSquare('e4')},change:'go',ticks:5});
const game:AiStudy = {
  edition:OFFICIAL_ID, me:'W', model:'A50', sims:64, time:2, interrupted:false, start:'chess',
  line:change+pass+pass, ending:'board', tail:0,
  reply:{settled:1,behind:true,enjoyed:4,options:3,specialty:'chess',prediction:'W',
    changes:[{ply:1,surprise:4,clear:5,understood:2}]},
};
const encode = (patch:object={})=>JSON.stringify({t:'shareAI',id:123,study:{...game,...patch}});

test('駒種、成り、反転後の変更、パス、最大時間を1手7文字で復元',()=>{
  for (const change of MODES) {
    const turns:StudyTurn[] = [
      ...KINDS.map(kind=>({move:{type:'place' as const,kind,at:63},change,ticks:MAX_TICKS})),
      ...(['Q','R','N','B'] as const).map(promotion=>({move:{type:'move' as const,from:0,to:63,promotion},ticks:0,change})),
      {move:{type:'pass'},change,ticks:MAX_TICKS},
    ];
    expect(unpackStudy(turns.map(packStudyTurn).join(''))).toEqual(turns);
  }
  expect(unpackStudy('zzzzzzz'+pass)).toBeNull();
  expect(unpackStudy('0000zzz'+pass)).toBeNull();
  expect(unpackStudy('??'+pass)).toBeNull();
  expect(()=>packStudyTurn({move:{type:'pass'},ticks:MAX_TICKS+1})).toThrow();
});

test('通信上限内。端末の余分な情報は保持せず、不正な対局条件は拒む',()=>{
  const line=pass.repeat(AI_STUDY_LIMIT);
  expect(Buffer.byteLength(encode({line}))).toBeLessThan(4096);
  expect(parseClientMessage(encode({line}))).toBeTruthy();
  expect(parseClientMessage(encode({key:'device',name:'secret',reply:{...game.reply,extra:true}})))
    .toEqual({t:'shareAI',id:123,study:game});
  for (const m of [{line:line+pass},{line:pass},{sims:32},{time:-1},{time:3},{model:'unknown'},{reply:null},
    {interrupted:0},{tail:1},{edition:''},{start:'x'},{reply:{...game.reply,enjoyed:8}}])
    expect(parseClientMessage(encode(m))).toBeNull();
});

test('勝敗をサーバーで再現。終局後の手、違法な変更、存在しない手への感想を受け付けない',()=>{
  expect(replayAiStudy(game)?.game.result?.reason).toBe('goScore');
  const short = {...game,line:change+pass,reply:undefined};
  expect(replayAiStudy({...short,ending:'resign'})?.game.result?.winner).toBe('B');
  expect(replayAiStudy({...short,ending:'timeout',tail:1795})?.game.result?.winner).toBe('B');
  expect(replayAiStudy({...short,ending:'timeout',tail:1700})).toBeNull();
  expect(replayAiStudy({...short,ending:'resign',tail:2000})).toBeNull();
  for (const x of [short,{...game,line:game.line+pass},{...game,line:pass+pass},
    {...game,reply:{...game.reply!,settled:4}},
    {...game,reply:{...game.reply!,changes:[{ply:2,surprise:4,clear:5}]}},
    {...game,reply:{...game.reply!,changes:[{ply:1,surprise:4,clear:5,understood:3}]}}])
    expect(replayAiStudy(x)).toBeNull();
});

test('一局一回の任意提供。対戦・成績・両者の感想と分け、退会時と90日経過後に削除',()=>{
  const dir = mkdtempSync(join(tmpdir(),'frontier-local-ai-'));
  const db = join(dir,'beta.db');
  let now = Date.now();
  let store = new Store(db,{now:()=>now});
  try {
    const id = store.login('a'.repeat(32));
    const player = store.profile(id);
    expect(analyzeAi(db)).toEqual({});
    expect(store.saveAiStudy(id,123,game)).toBe(true);
    expect(store.saveAiStudy(id,123,game)).toBe(true);
    expect(store.saveAiStudy(id,123,{...game,me:'B'})).toBe(false);
    expect(store.saveAiStudy(id,121,{...game,line:pass+pass})).toBe(false);
    expect(store.profile(id)).toEqual(player);
    expect(betaSummary(db)).toEqual({});
    const a = analyzeAi(db)[OFFICIAL_ID]!;
    expect(a.allReported.shared).toBe(1);
    expect(a.allReported.withReply).toBe(1);
    expect(a.allReported.humanEnjoyment.mean).toBe(4);
    expect(Object.values(a.allReported.settled)[0]!.noInterruptSecondsLeft.mean).toBe(2);
    expect(a.perception).not.toHaveProperty('settled');
    expect(a.perception.final.behind!.seats).toBe(1);
    expect(a.perception.final.unknown).toBeUndefined();
    expect(JSON.stringify(a)).not.toContain(player.name);
    expect(JSON.stringify(a)).not.toContain(game.line);
    store.deleteAccount(id);
    expect(analyzeAi(db)).toEqual({});
    const next = store.login('c'.repeat(32));
    expect(store.saveAiStudy(next,125,{...game,reply:undefined})).toBe(true);
    store.close();
    now += 91*86400000;
    store = new Store(db,{now:()=>now});
    expect(analyzeAi(db)).toEqual({});
    const inspect = new DatabaseSync(db,{readOnly:true});
    try { expect(inspect.prepare('SELECT count(*) AS n FROM games').get()!.n).toBe(0); }
    finally { inspect.close(); }
  } finally {
    store.close();
    rmSync(dir,{recursive:true});
  }
});
