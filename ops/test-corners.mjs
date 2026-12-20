// 縦長の画面で研究問題を最後まで操作。対象は手元のビルドか開発サイトのみ。
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright-core';
import { preview } from './play-beta.mjs';
const site=process.argv.includes('--live')?null:await preview(0,{},'apps/web/dist');
const browser=await chromium.launch({headless:true,args:['--disable-gpu']});
const ctx=await browser.newContext({locale:'ja-JP',isMobile:true,hasTouch:true,viewport:{width:375,height:812}});
const page=await ctx.newPage();
page.setDefaultTimeout(18000);
const failures=[];
page.on('pageerror',e=>failures.push(e.message));
page.on('websocket',ws=>ws.on('framesent',({payload})=>{
  const m=JSON.parse(String(payload));
  if(m.t==='play'||m.t==='shareAI'||m.study||m.move||m.turns) failures.push(m.t);
}));
const square=p=>page.locator('.cell[aria-label="'+p+'"]').first().click();
const snap=async name=>{
  if(process.env.FRONTIER_SCREENSHOTS)await page.screenshot({path:process.env.FRONTIER_SCREENSHOTS+'/'+name+'.png'});
};
try{
  const url=site?.url??'https://play.mind-atlas.org/?beta=1';
  await page.goto(url+'&challenge=27&problem=9');
  const room=page.locator('.trial-room');
  assert.equal(await room.locator('.study-nav select').inputValue(),'8');
  assert.match(await room.locator('.even-condition').innerText(),/白の逃げ道/);
  const details=room.locator('.corner-solution');
  assert.ok(!(await details.locator('p').first().isVisible()));
  await snap('corners');
  await details.locator('summary').click();
  assert.match(await details.innerText(),/ナイトをc2/);
  await details.locator('summary').click();
  await room.locator('.even-start').click();
  await page.locator('.rc button').click();
  await page.locator('.tray button').nth(4).click();
  await square('c2');
  const confirm=page.locator('.trial-confirm');
  if(await confirm.isVisible())await confirm.getByRole('button',{name:'確定する'}).click();
  await page.locator('.ply-now').filter({hasText:'21手目'}).waitFor();
  await square('c3');
  await square('b2');
  await page.getByText('白黒を入れ替えて再戦').waitFor();
  await snap('corners-finish');
  assert.match(await page.locator('body').innerText(),/チェス・チェックメイト/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.local')),null);
  assert.deepEqual(failures,[]);
  console.log('OK',url,'19 Nc2+ 20 Ka1-b1 21 Qc3xb2#, no transmitted moves');
}catch(e){
  console.log((await page.locator('body').innerText()).slice(-380));
  await snap('corners-interrupted');
  throw e;
}finally{
  await browser.close();
  await site?.close();
}
