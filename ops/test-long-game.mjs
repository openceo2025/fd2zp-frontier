// 400手の端末対局を、アプリと同じブラウザ用Workerに読み込ませる。
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {preview} from './play-beta.mjs';
const read=f=>JSON.parse(readFileSync(new URL('../ai/reports/frontier-next/'+f,import.meta.url),'utf8'));
const {row}=read('long-game.json');
const {rule}=read('deflect.json');
const {start,turns}=read('web-starts-frontier-b1.json').starts[40];
const line=turns.concat(row.line);
assert.equal(line.length,400);
const app=await preview(0);
const browser=await chromium.launch({headless:true,args:['--disable-gpu']});
try{
  const page=await browser.newPage({locale:'ja-JP'});
  const errors=[];
  const downloads=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.url().includes('.wasm')&&!r.url().includes('?'))downloads.push(r.url())});
  await page.goto(app.url);
  const answers=await page.evaluate(async({line,start,rule})=>{
    const {compute}=await import('/src/game/portable.ts');
    const ctrl=new AbortController();
    const answers=[];
    for(const id of ['A50','B40']){
      await compute(id,rule,start,line.slice(0,398),8,ctrl.signal);
      await compute(id,rule,start,line.slice(0,399),8,ctrl.signal);
      answers.push(await compute(id,rule,start,line,64,ctrl.signal));
    }
    return answers.map(({move,to})=>[move,to]);
  },{line,start,rule});
  assert.deepEqual(answers,[[3371,null],[2219,null]]);
  assert.deepEqual(errors,[]);
  console.log('OK: both workers can continue at ply 401',answers,downloads.length);
}finally{
  await browser.close();
  await app.close();
}
