// 実配信と、同じCSPを課した手元の配布用ビルドの両方を検査する。
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export async function checkOpponent(browser, url, shots, mockHeaders = false) {
  const ctx = await browser.newContext({ locale:'ja-JP',isMobile:true,hasTouch:true, viewport:{width:375,height:812} });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [], downloaded = [], sent = [];
  let workerCsp='';
  let seenWorker=false;
  try {
    // 端末内のコイントスだけ固定し、先手で e4 を指して待つ。相手の思考には乱数を使わない。
    await page.addInitScript(() => { Math.random=()=>.25; });
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('console',e=>{ if (/violates.+policy|wasm.+fail/i.test(e.text())) errors.push(e.text()); });
    page.on('worker',()=>{ seenWorker=true; });
    page.on('websocket',ws=>ws.on('framesent',({payload})=>{
      const msg=JSON.parse(String(payload));
      if (msg.t==='play' || msg.move || msg.turns) sent.push(msg.t);
    }));
    page.on('response',res=>{
      if (/\/portable-worker-/.test(res.url())) workerCsp=res.headers()['content-security-policy'] || '';
    });
    const policy = file=>readFileSync(new URL('../deploy/'+file,import.meta.url),'utf8')
      .match(/add_header Content-Security-Policy "([^"]+)"/)[1];
    const shellPolicy=policy('headers.conf');
    const isolated=policy('nginx.conf');
    await ctx.route('**/*',async route=>{
      const req=route.request();
      if (new URL(req.url()).origin!==new URL(url).origin) return route.abort();
      const path=new URL(req.url()).pathname;
      if (/\.(bin|wasm)$/.test(path)) downloaded.push(path);
      if (!['GET','HEAD'].includes(req.method()) && path!=='/key') sent.push(path);
      if (!mockHeaders || !(/^\/assets\/portable-worker-/.test(path)||path==='/')) return route.continue();
      const res=await route.fetch();
      return route.fulfill({response:res, headers:{...res.headers(),'content-security-policy':path==='/'?shellPolicy:isolated}});
    });
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await page.goto(url+'&ai=1');
    const control=page.getByRole('checkbox',{name:/自己対局AIに挑む.*B40/});
    assert.equal(await control.isChecked(),false);
    assert.deepEqual(downloaded,[]);
    await control.check();
    await page.getByText(/最後まで同じAI/).waitFor({timeout:60000});
    assert.equal(seenWorker,true);
    assert.equal(workerCsp,isolated);
    assert.equal(downloaded.length,2);
    await page.getByRole('radio',{name:'ふつう'}).click();
    if (shots) await page.screenshot({path:join(shots,'b40-start.png')});
    await page.locator('.time').first().click();
    await page.locator('.pick button').filter({hasText:'チェス'}).click();
    await page.locator('.game .trial-tag').waitFor();
    await click('e2');
    await click('e4');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('three-rules.local'))?.game.log.length===2);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('three-rules.local')).challenge),{id:'B40',sims:64});
    if (shots) await page.screenshot({path:join(shots,'b40-play.png')});
    assert.deepEqual(errors,[]);
    assert.deepEqual(sent,[]);
    console.log('OK B40 opt-in, isolated worker, two downloads, legal reply, no moves sent');
  } catch(err) {
    console.log(errors,workerCsp,downloaded,(await page.locator('body').innerText()).slice(-380));
    throw err;
  } finally { await ctx.close(); }
}
