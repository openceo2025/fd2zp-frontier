// 独立確認で一つだけある詰み筋を逃して負けた局から、練習に使える局面を検算。
// node ai/browser/service-missed.mjs final256 （未集計の試験や確認試験以外は拒否）
import {strict as assert} from 'node:assert';
import {registerHooks} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {constants,setPriority} from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next) {
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  const result=next(s,c);
  return s.endsWith('.json')?{...result,importAttributes:{type:'json'}}:result;
}});
const stage=process.argv[2];
assert.ok(['final3','final64','final256'].includes(stage));
const E=await import('@three-rules/engine');
const {token,notation,playCode}=await import('../../apps/web/src/study/study-move.ts');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {threats}=await import('../../apps/web/src/study/guard.ts');
const rule=E.TRIALS[E.SIX_ENTRY_ID];
const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;
const nets=Object.fromEntries(await Promise.all([['a50','a50'],['b40','player']].map(
  async ([model,engine])=>[model,await mobilePlayer(bytes(engine+'.wasm'),bytes(model+'.bin'))])));
const ai=path=>fileURLToPath(new URL('../'+path,import.meta.url));
const rows=JSON.parse(execFileSync(ai('.venv/Scripts/python.exe'),['-X','utf8','-B','-c',String.raw`
from frontier.service_results import verified
from frontier import service_plan as p
from frontier.edition import edition,game_rules
import json,sys,numpy as np
stage=sys.argv[1]
info,_=verified(stage)
choices=p.read(p.REPORT/('defense-'+stage+'.json'))
tactic=p.REPORT/('decisions-'+stage+'.json')
if choices['source']!=p.sha(tactic) or p.read(tactic)['source']!=p.sha(p.REPORT/(stage+'.json')):
    raise ValueError("source changed")
if info['rules']!={choices['candidate']:game_rules(edition('frontier-study-15-six'))}:
    raise ValueError("selected rules differ")
out=[]
for c in choices['examples']:
    f=c['file']
    if f not in info['blocks']:raise ValueError("unverified")
    with np.load(p.GAMES/p.BY_NAME[stage].tag/f,allow_pickle=False) as data:
        i=c['row'];x=data['x'][i];m=data['moves'];a,b=data['offsets'][i:i+2]
        if x[1]!=2 or x[4]==9 or x[3]!=(1 if c['ply']%2==0 else -1):
            raise ValueError("not a loss")
        out.append(dict(c,uid=int(x[25]),line=m[a:b].tolist()))
print(json.dumps(out))
`,stage],{cwd:ai(''),encoding:'utf8',windowsHide:true,
  env:{...process.env,FRONTIER_REPLY:'1',CUDA_VISIBLE_DEVICES:'-1',OPENBLAS_NUM_THREADS:'1'}}));
const act=s=>token(s.log.at(-1).move);
const steps=s=>s.log.map(e=>[token(e.move),e.change?E.MODES.indexOf(e.change.to):null]);
const samples=[];
for (const {line,...c} of rows) {
  const prefix=line.slice(0,c.index);
  const start=E.newGame('reversi',rule.id);
  const state=prefix.reduce(perform,start);
  const end=line.reduce(perform,start);
  assert.equal(state.log.length,c.ply-1);
  assert.ok(c.ply>16&&end.result?.winner&&end.result.winner!==state.turn);
  const {wins,declarations}=threats(state);
  assert.equal(declarations,c.legal);
  assert.equal(wins.length,1);
  const [{entry,replies}]=wins;
  assert.equal(act(entry),c.action);
  assert.equal(replies.length,c.answers);
  const actual=steps(end)[c.ply-1];
  assert.ok(actual[0]!==c.action||actual[1]!==0);
  const branches=replies.map(({after,mate})=>{
    assert.equal(mate.result?.reason,'checkmate');
    assert.equal(mate.result?.winner,state.turn);
    return [act(after),act(mate)];
  });
  const web={};
  for (const [key,net] of Object.entries(nets)) {
    net.load(rule,2,steps(end),true);
    for(const {mate} of replies) net.load(rule,2,steps(mate),true);
    net.load(rule,2,steps(state));
    const {move,to}=net.reply(256);
    playCode(state,move|((to===null?0:to+1)<<16));
    web[key]={move,to,found:move===c.action&&to===0};
  }
  const trial=samples.push({stage,...c,turn:state.turn,prefix,actual,branches,web});
  if (stage==='final64'&&c.file==='2-2-000-01.npz'&&c.row===1736) {
    const {whitePuzzle}=await import('../../apps/web/src/study/trial-room.ts');
    const puzzle=whitePuzzle();
    assert.deepEqual(state,puzzle.chess[0]);
    assert.deepEqual(steps(end).slice(0,20),steps(puzzle.actual.at(-1)));
    assert.equal(end.log.length,109);
    assert.equal(end.mode,'go');
    assert.equal(end.result.winner,'B');
    for(const attempt of Object.values(web))assert.deepEqual([attempt.move,attempt.to],actual);
  }
  console.log(stage,trial,c.file,c.row,c.ply,state.turn,notation(c.action),
    'vs',notation(actual[0]),actual[1],branches.length,
    Object.values(web).map(v=>v.found?'found':notation(v.move)).join(' '));
}
if(stage==='final64')assert.ok(samples.some(t=>t.file==='2-2-000-01.npz'&&t.row===1736));
writeFileSync(ai('data/service-300k/missed-'+stage+'.json'),JSON.stringify(samples,null,2)+'\n');
console.log(stage,'checked',samples.length,'missed by both web players at 256',
            samples.filter(t=>Object.values(t.web).every(v=>!v.found)).length);
