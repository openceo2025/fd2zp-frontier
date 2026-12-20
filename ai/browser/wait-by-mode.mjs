// 2種目目が囲碁なら23手、ほかは15手。開始から一意に定まるので、対局結果を再利用する。
import {strict as assert} from 'node:assert';
import {readFileSync,existsSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const reports=new URL('../reports/frontier-next/',import.meta.url);
const sources={};
function read(name){
  const text=readFileSync(new URL(name+'.json',reports),'utf8').replaceAll('\r\n','\n');
  sources[name]=createHash('sha256').update(text).digest('hex');
  return JSON.parse(text);
}
const earlier=read('same-start'),later=read('same-start-23');
assert.deepEqual(earlier.spec,later.spec);
assert.equal(earlier.settings.secondFrom,15);
assert.equal(later.settings.secondFrom,23);
assert.deepEqual({...earlier.settings,id:later.settings.id,secondFrom:23},later.settings);
const {starts}=read('web-starts-frontier-b1');
const choose=[later,earlier,earlier];
function summarize(games){
  const n=games.length,done=games.filter(g=>g.first!==null),cut=n-done.length;
  const score=done.reduce((v,g)=>v+g.first,0);
  const final=['chess','go','reversi'].map(m=>done.filter(g=>g.end===m).length);
  const changes=[0,1,2].map(k=>done.filter(g=>g.switches.length===k).length);
  for(const counts of [final,changes])assert.equal(counts.reduce((a,b)=>a+b),n-cut);
  return {n,cut,score,bounds:[score/n,(score+cut)/n],final,changes};
}
const result={sources,wait:choose.map(v=>v.settings.secondFrom),levels:{}};
for(const level of [8,64]){
  const games=[[],[],[]];
  for(const [j,start] of starts.entries())for(const seat of [0,1]){
    const m=start.start,k=[level,j+3,seat].join('-');
    assert.ok(earlier.games[k]&&later.games[k]);
    games[m].push(choose[m].games[k]);
  }
  const byStart=games.map(summarize);
  byStart.forEach((d,m)=>{
    const ref=choose[m].comparisons[level].byStart[m].reply;
    assert.equal(d.n,64);
    for(const k of ['n','cut','score','bounds','final'])assert.deepEqual(d[k],ref[k]);
    assert.deepEqual(d.changes,ref.switches);
  });
  const bounds=byStart.map(d=>d.bounds);
  const least=Math.max(0,Math.max(...bounds.map(v=>v[0]))-Math.min(...bounds.map(v=>v[1])));
  const most=Math.max(...bounds.flatMap((v,i)=>bounds.map((w,j)=>i===j?0:v[1]-w[0])));
  result.levels[level]={byStart,all:summarize(games.flat()),gap:[least,most]};
  console.log(level,bounds,[least,most],result.levels[level].all);
}
const target=new URL('wait-by-mode.json',reports);
if(existsSync(target))assert.deepEqual(JSON.parse(readFileSync(target,'utf8')),result);
else writeFileSync(target,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
