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
  await page.goto(url+'&challenge=27&problem=10');
  assert.equal(await room.locator('.study-nav select').inputValue(),'9');
  const plans=room.locator('.room-controls button');
  assert.equal(await plans.count(),5);
  assert.equal(await plans.filter({hasText:'応答23'}).getAttribute('aria-pressed'),'true');
  assert.ok(!(await details.locator('p').first().isVisible()));
  await plans.filter({hasText:'β1'}).click();
  assert.match(await room.locator('.even-condition').innerText(),/間に合いません/);
  await plans.filter({hasText:'応答23'}).click();
  assert.match(await room.locator('.even-condition').innerText(),/10枚/);
  await snap('last-two');
  await room.locator('.even-start').click();
  await page.locator('.rc button').click();
  const pawn=page.locator('.tray button').nth(5);
  if(await pawn.isVisible()&&await pawn.isEnabled())await pawn.click();
  await square('e1');
  if(await confirm.isVisible())await confirm.getByRole('button',{name:'確定する'}).click();
  await page.locator('.ply-now').filter({hasText:'66手目'}).waitFor();
  await square('h8');
  await square('g7');
  await page.getByText('白黒を入れ替えて再戦').waitFor();
  await snap('last-two-finish');
  assert.match(await page.locator('body').innerText(),/チェス・チェックメイト/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.local')),null);
  assert.deepEqual(failures,[]);
  console.log('OK',url,'64 Pe1 65 fxg5 66 Bxg7#, no transmitted moves');
  await page.goto(url+'&challenge=27&problem=11');
  assert.equal(await room.locator('.study-nav select').inputValue(),'10');
  assert.match(await room.locator('.even-condition').innerText(),/256回探索/);
  assert.ok(!(await details.locator('p').first().isVisible()));
  await snap('gift');
  await room.locator('.even-start').click();
  await page.locator('.rc button').click();
  await page.locator('.tray button').nth(3).click();
  await square('d2');
  if(await confirm.isVisible())await confirm.getByRole('button',{name:'確定する'}).click();
  await page.locator('.ply-now').filter({hasText:'19手目'}).waitFor();
  await square('f2');
  await square('g4');
  await page.getByText('白黒を入れ替えて再戦').waitFor();
  await snap('gift-finish');
  assert.match(await page.locator('body').innerText(),/チェス・チェックメイト/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.local')),null);
  assert.deepEqual(failures,[]);
  console.log('OK',url,'17 Bd2 18 Kxe2 19 Ng4#, no transmitted moves');
  for(const [model,plan] of [['A50','応答15'],['A50','王手応答'],['B40','王手応答']]){
    await page.goto(url+'&challenge=27&problem=12');
    assert.equal(await room.locator('.study-nav select').inputValue(),'11');
    assert.equal(await plans.filter({hasText:'王手応答'}).getAttribute('aria-pressed'),'true');
    assert.ok(!(await details.locator('p').first().isVisible()));
    await plans.filter({hasText:plan}).click();
    const change=plan==='王手応答';
    assert.match(await room.locator('.even-turn').innerText(),change?/1通り/:/0通り/);
    await room.getByLabel('対局相手').selectOption(model);
    await snap('escape-'+(change?'check':'prior'));
    await room.locator('.even-start').click();
    await page.locator('.ply-now').filter({hasText:'23手目'}).waitFor();
    if(change) await page.locator('.rc button').click();
    await square('e7');
    await square('d6');
    if(await confirm.isVisible())await confirm.getByRole('button',{name:'確定する'}).click();
    if(change){
      await page.locator('.ply-now').filter({hasText:'25手目'}).waitFor();
      assert.match(await page.locator('body').innerText(),/囲碁/);
    }else{
      await page.getByText('白黒を入れ替えて再戦').waitFor();
      assert.match(await page.locator('body').innerText(),/チェス・チェックメイト/);
    }
    await snap('escape-'+(change?'go':'mate'));
    assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.local')),null);
    assert.deepEqual(failures,[]);
    console.log('OK',url,model,plan,change?'Ke7-d6 to Go, move 25':'Ke7-d6 Rc5-c6#','no transmitted moves');
  }
}catch(e){
  console.log((await page.locator('body').innerText()).slice(-380));
  await snap('corners-interrupted');
  throw e;
}finally{
  await browser.close();
  await site?.close();
}
