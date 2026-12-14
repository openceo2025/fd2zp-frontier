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
    assert.equal(await page.getByText('切り札を振り返る').count(),0);
    await click('投了');
    await click('投了する');
    await click('切り札を振り返る');
    const study = page.locator('.trial-fork');
    const options = study.getByRole('combobox');
    assert.ok(await options.locator('option').count() >= 1);
    assert.ok(await study.getByRole('button',{name:'5手',exact:true}).isDisabled());
    const number = async () => page.evaluate(()=>JSON.parse(localStorage.getItem('three-rules.records')).length);
    assert.equal(await number(),1);
    await click('B40で両方の続きを5手読む');
    await study.getByText(/本譜は実際の対局/).waitFor();
    await click('5手');
    await click('今、変える');
    await study.getByText(/囲碁.*5手後/).waitFor();
    if (shots) await page.screenshot({path:join(shots,'fork-change.png')});
    await click('温存する');
    await study.getByText(/5手後/).waitFor();
    if (shots) await page.screenshot({path:join(shots,'fork-hold.png')});
    await click('本譜');
    await study.getByText('本譜はここまで').waitFor();
    assert.equal(await number(),1);
    assert.equal(downloaded.length,2);
    assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.local')),null);
    console.log('OK completed game only, both 5-ply forks, no new record');
    await click('戻る');
    await click('トップへ');
    await click('成績');
    const local = page.getByRole('tab',{name:'CPU・1台で2人'});
    if (await local.count()) await local.click();
    await page.locator('.games button').first().click();
    await click('検討');
    await options.selectOption('0');
    await click('今、変える');
    await study.getByText(/囲碁.*直後/).waitFor();
    await click('戻る');
    await click('閉じる');
    assert.equal(await number(),1);
    console.log('OK opened finished local game and returned from review');
    await page.goto(url+'&challenge=1');
    await page.getByText('AIが落とした一局。ここから勝てますか？').waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(),/f2|詰み|3手詰め/);
    if(shots) await page.screenshot({path:join(shots,'duel-start.png'),animations:'disabled'});
    await click('黒で指し継ぐ');
    await page.locator('.game .rc button').click();
    await click('f2');
    await click('確定する');
    await page.locator('.recent').filter({hasText:'e1-f1'}).waitFor();
    if(shots) await page.screenshot({path:join(shots,'duel-defend.png'),animations:'disabled'});
    await click('h1');
    await click('g2');
    await page.getByText('3手で詰み。黒を持ったB40が見落とした勝ち筋です。').waitFor();
    if (shots) await page.screenshot({path:join(shots,'duel-won.png'),animations:'disabled'});
    await click('全ての応手を確かめる');
    await click('答えを見る');
    await page.getByText(/B40に黒を持たせると/).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.local')),null);
    assert.equal(await number(),1);
    assert.equal(downloaded.length,4);
    console.log('OK β1 challenge from turn 61 vs B40 at 256, no extra result');
    assert.deepEqual(errors,[]);
    assert.deepEqual(sent,[]);
    console.log('OK B40 opt-in, isolated worker, two downloads per session, legal reply, no moves sent');
  } catch(err) {
    console.log(errors,workerCsp,downloaded,(await page.locator('body').innerText()).slice(-380));
    throw err;
  } finally { await ctx.close(); }
}
