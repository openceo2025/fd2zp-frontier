// 開発サイトでも対局は端末内。研究画面から手や棋譜が送られないことを確認する。
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright-core';
import { preview } from './play-beta.mjs';

const site=process.argv.includes('--live')?null:await preview(0,{},'apps/web/dist');
const url=(site?.url??'https://play.mind-atlas.org/?beta=1')+'&challenge=27&problem=16';
const browser=await chromium.launch({headless:true,args:['--disable-gpu']});
try{
  for(const [width,height,locale] of [[375,812,'ja-JP'],[320,640,'ja-JP'],[390,844,'en-US']]){
    const context=await browser.newContext({locale,viewport:{width,height},isMobile:true,hasTouch:true});
    const page=await context.newPage();
    const failures=[];
    page.on('pageerror',e=>failures.push(e.message));
    page.on('websocket',ws=>ws.on('framesent',({payload})=>{
      const packet=JSON.parse(String(payload));
      if(['play','shareAI','join','match'].includes(packet.t)||packet.study||packet.move||packet.turns) failures.push(packet.t);
    }));
    await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
    page.setDefaultTimeout(12000);
    await page.goto(url);
    const square=p=>page.locator('.trial-room .cell[aria-label="'+p+'"]').click();
    const tip=page.locator('.chance-tip');
    const click=i=>page.locator('.chance-actions button').nth(i).click();
    const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    const shot=async name=>{
      if(!process.env.FRONTIER_SCREENSHOTS)return;
      await page.waitForTimeout(1150);
      await page.screenshot({path:process.env.FRONTIER_SCREENSHOTS+'/chance-'+name+'-'+width+'.png'});
    };
    await tip.waitFor();
    assert.equal(await page.locator('.trial-room .study-nav select').inputValue(),'15');
    assert.equal(await page.locator('.trial-room .target-dot').count(),6);
    await fits();await shot('start');
    await square('c7');
    assert.match(await tip.innerText(),/32/);
    await square('b7');
    assert.match(await tip.innerText(),/8対8|8–8/);
    await click(0);
    await square('e2');
    assert.match(await tip.innerText(),/36/);
    assert.equal(await page.locator('.trial-room .target-dot').count(),9);
    await square('f4');
    await square('g5');
    assert.match(await tip.innerText(),/黒が先に変えられます|Black can switch first/);
    await fits();await shot('solve');
    await click(1);await click(1);
    await square('b2');await square('a2');
    assert.ok(await page.locator('.chance-tip.solved').isVisible());
    await click(2);
    await click(1);await click(1);
    assert.match(await tip.innerText(),/b7/);
    await click(1);
    assert.match(await tip.innerText(),/e3/);
    await shot('royal');
    await click(1);await click(1);
    assert.match(await tip.innerText(),/詰み|Checkmate/);
    assert.ok(await page.locator('.chance-actions button').nth(1).isDisabled());
    await click(2);
    assert.ok(await page.locator('.chance-tip.solved').isVisible());
    await page.locator('.corner-solution summary').click();
    await fits();
    if(locale==='en-US')assert.doesNotMatch(await page.locator('.trial-room').innerText(),/[ぁ-んァ-ヶ一-龯]/);
    if(width===375){
      await page.locator('.trial-room .even-settings select').first().selectOption('pair');
      await page.locator('.even-start').click();
      await page.locator('.ply-now').filter({hasText:'11手目'}).waitFor();
      assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.local')),null);
    }
    assert.deepEqual(failures,[]);
    console.log('First chance',width,locale,'opening, missed defense, two replies, succession, mate, no moves sent');
    await context.close();
  }
}finally{
  await browser.close();
  await site?.close();
}
