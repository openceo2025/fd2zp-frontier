// 3手決着を作る囲碁着手と宣言。端末版にはそれまでの囲碁の棋譜だけを読ませる。
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync,existsSync,writeFileSync } from 'node:fs';
import { setPriority,constants } from 'node:os';
import { BETA1 } from '../../packages/engine/src/edition.ts';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';

setPriority(0,constants.priority.PRIORITY_LOW);
const folder=new URL('../reports/frontier-next/',import.meta.url);
const json=p=>JSON.parse(readFileSync(p,'utf8'));
const hash=bytes=>createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const bytes=name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const first=[],rest=[];
for (const tag of ['openhand','pure','forge']){
  const seen=new Set();
  for(const t of json(new URL('shore-checked-'+tag+'.json',folder)).tasks) {
    const key=tag+'-'+t.file+'-'+t.row;
    const which=seen.has(key)?rest:first;
    which.push({game:key,ply:t.ply,history:t.history,answers:t.answers.map(a=>a.at),historical:t.historical});
    seen.add(key);
  }
}
assert.equal(first.length,8);
assert.equal(rest.length,9);
// 正解が実際の棋譜に残った局を冒頭にする。残りは出典順。
first.sort((a,b)=>Number(b.historical)-Number(a.historical));
const tasks=first.concat(rest);
const report={trial:BETA1,main:first.length,tasks,models:{}};
for(const [tag,module,weights] of [['a50','a50.wasm','a50.bin'],['b40','player.wasm','b40.bin']]){
  const wasm=bytes(module),w=bytes(weights);
  const player=await mobilePlayer(wasm,w);
  const result={binary:hash(wasm),weights:hash(w),answers:{}};
  for(const sims of [8,64,256]){
    const answers=tasks.map(({history})=>{
      assert.ok(history.every(m=>m>=0x8000 && m<=0xc000));
      player.load(BETA1,1,history.map(m=>[m,null]));
      const {move,to}=player.reply(sims);
      assert.ok((move>=0x8000 && move<=0xc000) && (to===null||to===2));
      return [move,to];
    });
    result.answers[sims]=answers;
    const success=answers.map(([move,to],i)=>Number(to===2 && tasks[i].answers.includes(move===0xc000?64:move&63)));
    console.log(tag,sims,success.join(''),success.slice(0,8).reduce((x,y)=>x+y),success.slice(8).reduce((x,y)=>x+y));
  }
  report.models[tag]=result;
}
const output=new URL('shore-play.json',folder);
if(existsSync(output))assert.deepEqual(json(output),report);
else if(process.argv.includes('--save'))writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
else throw Error('Missing report');
