// 提供の確認ボタンまで試すのは、このプロセスが作るメモリー内の試験サーバーだけ。
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from './play-beta.mjs';

if (!process.argv[2]) throw Error('Specify the web build directory');
const app = await preview(0,{},process.argv[2]);
const browser = await chromium.launch({ headless:true,args:['--disable-gpu'] });
try {
  for (const model of ['B40','A50']) {
    const p = await browser.newPage({viewport:{width:360,height:740},locale:'ja-JP',isMobile:true,hasTouch:true});
    const button = name => p.getByRole('button',{name,exact:true});
    const click = name => button(name).click();
    const sent = [], errors = [];
    p.setDefaultTimeout(15000);
    await p.addInitScript(()=>{ Math.random=()=>.25; });
    await p.route('**/*', route=> new URL(route.request().url()).origin === new URL(app.url).origin
      ? route.continue() : route.abort());
    p.on('pageerror',e=>errors.push(String(e)));
    p.on('websocket',ws=>ws.on('framesent',({payload})=>{
      const m = JSON.parse(String(payload));
      if (m.t==='shareAI' || m.study || m.reply) sent.push(m);
    }));
    try {
      await p.goto(app.url+'&ai='+(model==='B40'?1:2));
      await p.getByRole('checkbox',{name:new RegExp('自己対局AIに挑む.*'+model)}).check();
      await p.getByText(/最後まで同じAI/).waitFor({timeout:60000});
      await p.getByRole('radio',{name:'ふつう'}).click();
      await p.locator('.time').first().click();
      await p.locator('.pick button').filter({hasText:'チェス'}).click();
      await p.locator('.game .board.mode-chess').waitFor();
      assert.equal(await p.locator('.game .trial-tag').count(),0);
      await click('e2'); await click('e4');
      await p.waitForFunction(()=>JSON.parse(localStorage.getItem('three-rules.local'))?.game.log.length===2);
      assert.equal(await button('棋譜を提供（任意）').count(),0);
      await click('投了'); await click('投了する');
      await button('棋譜を提供（任意）').waitFor();
      const shot = async tag => {
        if (process.env.FRONTIER_SCREENSHOTS) await p.screenshot({animations:'disabled',path:join(process.env.FRONTIER_SCREENSHOTS,'share-'+tag+'.png')});
      };
      await shot('end');
      await click('棋譜を提供（任意）');
      await p.getByText(/プレイヤー番号/).waitFor();
      await shot('dialog');
      await p.locator('.trial-review').getByRole('button',{name:'閉じる'}).click();
      assert.equal(sent.length,0);
      await click('棋譜を提供（任意）');
      if (model==='A50') await p.locator('.trial-score').first().getByRole('button',{name:'4'}).click();
      assert.equal(sent.length,0);
      await click('この1局を送る');
      await p.getByText(/この1局を受け取りました/).waitFor();
      assert.equal(sent.length,1);
      const [m] = sent;
      assert.equal(m.t,'shareAI');
      assert.equal(m.study.model,model);
      assert.equal(m.study.line.length,14);
      assert.equal(m.study.sims,64);
      assert.equal(m.study.me,'W');
      assert.equal(m.study.ending,'resign');
      if (model==='A50') assert.equal(m.study.reply.enjoyed,4);
      else assert.ok(!('reply' in m.study));
      assert.equal(await button('棋譜を提供（任意）').count(),0);
      assert.deepEqual(errors,[]);
      console.log('OK explicit consent only and receipt',model);
    } catch(e) {
      console.error((await p.locator('body').innerText()).slice(-480),errors);
      throw e;
    } finally { await p.close(); }
  }
} finally { await browser.close(); await app.close(); }
