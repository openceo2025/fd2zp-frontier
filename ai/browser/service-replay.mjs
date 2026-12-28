// 固定した6か所案。検算済みの研究用棋譜をTypeScriptで1手ずつ再生し、配布用Wasmの着手判定にも通す。
// 研究上の400手打切りはWebの終局条件ではない。長手数版で続けられることを別に確認。
import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';
import { constants,setPriority } from 'node:os';
import { readFileSync,existsSync,writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next) {
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const E=await import('@three-rules/engine');
const {perform}=await import('../../apps/web/src/study/read.ts');
const {token}=await import('../../apps/web/src/study/study-move.ts');
const rule=E.TRIALS[E.SIX_ENTRY_ID];
assert.equal(rule.reversiPoints,6);
const ai=p=>fileURLToPath(new URL('../'+p,import.meta.url));
const digest=b=>createHash('sha256').update(b).digest('hex');
const assets={};
const get=name=>{
  const bytes=readFileSync(ai('../apps/web/src/game/portable/'+name));
  assets[name]=digest(bytes);
  return Uint8Array.from(bytes).buffer;
};
const mobile=[],long=[];
for(const [model,player] of [['a50','a50'],['b40','player']]){
  const weights=get(model+'.bin');
  mobile.push(await mobilePlayer(get(player+'.wasm'),weights));
  long.push(await mobilePlayer(get('long-'+model+'.wasm'),weights));
}
const sourceFiles=['apps/web/src/game/portable-runtime.ts','apps/web/src/study/read.ts','apps/web/src/study/study-move.ts',
  ...execFileSync('git',['ls-files','--','packages/engine/src/*.ts'],{cwd:ai('../'),encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/)];
assert.ok(sourceFiles.includes('packages/engine/src/game.ts'));
const sources=Object.fromEntries(sourceFiles.map(p=>[p,digest(readFileSync(ai('../'+p)))]));
const reason=[null,'kingCapture','checkmate','stalemate','threefold','fiftyMove','insufficientMaterial','goScore','reversiCount'];
const stages=process.argv.slice(2);
assert.ok(stages.length);
for (const stage of stages) {
  assert.ok(['final3','final64','final256','special','policy'].includes(stage));
  const {size,cut,rows}=JSON.parse(execFileSync(ai('.venv/Scripts/python.exe'),['-X','utf8','-B','-c',String.raw`
from frontier.service_results import verified
from frontier import service_plan as p
from frontier.edition import edition,game_rules
import json,sys,numpy as np
name=sys.argv[1]; st=p.BY_NAME[name]; info,_=verified(name)
target=game_rules(edition("frontier-study-15-six"))
if not all(t==target for t in info['rules'].values()):raise ValueError("別のルールが混入")
out=[]
for file,_ in st.blocks():
    with np.load(p.GAMES/st.tag/file,allow_pickle=False) as f:
        x,off,m=f['x'],f['offsets'],f['moves']
        for i,row in enumerate(x):
            out.append([file,i,*map(int,row[[1,3,4,5,7,8]]),m[off[i]:off[i+1]].tolist()])
print(json.dumps(dict(size=info['games'],cut=info['cuts'],rows=out),separators=(',',':')))
`,stage],{cwd:ai(''),encoding:'utf8',windowsHide:true,maxBuffer:64*1024*1024,
    env:{...process.env,FRONTIER_REPLY:'1',CUDA_VISIBLE_DEVICES:'-1',OPENBLAS_NUM_THREADS:'1'}}));
  assert.equal(rows.length,size);
  const stats={games:0,plies:0,changes:0,unfinished:0,completed:[0,0,0],reasons:{},by_start:[0,0,0]};
  for(const [file,i,opening,score,reasonId,ending,phases,plies,line] of rows){
    if(stats.games%1200===0){
      if(existsSync(ai('models/stop')))throw Error('stopped before '+file+' '+i);
      console.log(stage,stats.games,'/',size,stats.plies,'plies');
    }
    try {
      const start=E.newGame(E.MODES[opening],rule.id);
      const end=line.reduce(perform,start);
      assert.equal(end.log.length,plies);
      assert.equal(E.MODES.indexOf(end.mode),ending);
      assert.equal(end.modes.length,phases);
      const steps=end.log.map(e=>[token(e.move),e.change?E.MODES.indexOf(e.change.to):null]);
      const complete=reasonId!==9;
      if (complete) {
        assert.ok(end.result);
        assert.equal(end.result.reason,reason[reasonId]);
        const winner=end.result.winner;
        assert.equal(winner?(winner===start.turn?1:-1):0,score);
        stats.completed[ending]++;
        stats.reasons[end.result.reason]=(stats.reasons[end.result.reason]??0)+1;
      } else {
        assert.equal(plies,400);
        assert.ok(!end.result && (end.stage==='change'||end.stage==='move'));
        stats.unfinished++;
      }
      for(const net of (plies>=400?long:mobile)) net.load(rule,opening,steps,complete);
      stats.by_start[opening]++;
      stats.changes+=phases-1;
      stats.plies+=plies;
      stats.games++;
    } catch(e) {console.error(stage,file,i,opening,score,reasonId,ending,phases,plies);throw e}
  }
  assert.equal(stats.unfinished,cut);
  assert.equal(stats.games,size);
  const out=ai('reports/service-300k/web-'+stage+'.json');
  const data={source:digest(readFileSync(ai('reports/service-300k/'+stage+'.json'))),
    checker:digest(readFileSync(fileURLToPath(import.meta.url))),sources,assets,stage,stats};
  if(existsSync(out))assert.deepEqual(JSON.parse(readFileSync(out,'utf8')),data);
  else writeFileSync(out,JSON.stringify(data,null,2).replace(/\n/g,'\r\n')+'\r\n',{flag:'wx'});
  console.log('Replayed',stage,JSON.stringify(stats));
}
