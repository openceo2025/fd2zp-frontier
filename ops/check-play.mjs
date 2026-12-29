// 配信されたWebと対局サーバーに接続する。人を募集せず、対局は端末内だけで行う。
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { BETA, BETA_ID } from '../packages/engine/src/edition.ts';
import { checkOpponent } from './check-opponent.mjs';

const origin = 'https://play.mind-atlas.org';
const rev = process.argv[2] ?? execFileSync('git',['rev-parse','--short=12','HEAD'],{encoding:'utf8'}).trim();
const shots = process.env.FRONTIER_SCREENSHOTS;
const browser = await chromium.launch({ headless:true, args:['--disable-gpu'] });
try {
  const context = await browser.newContext({ viewport:{width:375,height:812}, isMobile:true, hasTouch:true, locale:'ja-JP' });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(16000);
  page.on('pageerror', e => errors.push(String(e)));
  // ゲスト認証とWebSocketは本物。外部のGoogleログインやフォントは試験対象から外す。
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const welcome = new Promise(resolve => {
    page.on('websocket', ws => ws.on('framereceived', ({payload}) => {
      const msg = JSON.parse(String(payload));
      if (msg.t==='welcome') resolve(Array.isArray(msg.betaWaiting));
    }));
  });
  const shot = async name => {
    if (shots) await page.screenshot({ path:join(shots,'live-'+name+'.png'),animations:'disabled' });
  };
  const click = name => page.getByRole('button',{ name,exact:true }).click();
  const inspect = async path => {
    const response=await context.request.get(origin+path);
    assert.ok(response.ok(), String(response.status()));
    return await response.json();
  };
  const ver=await inspect('/version.json');
  const health=await inspect('/health');
  assert.equal(ver.revision,rev);
  assert.equal(health.trial,BETA_ID);
  assert.equal(health.protocol,11);
  assert.equal(health.ok,true);
  console.log('release',ver.build,ver.revision,health.trial,'protocol',health.protocol);
  await page.goto(origin+'/?beta=1');
  assert.equal(await page.getByRole('checkbox',{name:/試験版で遊ぶ/}).isChecked(),true);
  const timeout = new Promise(resolve => setTimeout(()=>resolve(false),12000).unref());
  assert.equal(await Promise.race([welcome,timeout]),true,'Server did not send a beta welcome');
  await shot('menu');
  await click('ルール');
  await page.getByText('試験版の遊び方',{exact:true}).waitFor();
  const guide=await page.locator('.rules').innerText();
  assert.ok(guide.includes(BETA.secondFrom+'手目') && guide.includes(BETA.chessMinimum+'個以上'));
  assert.ok(guide.includes('確定ルール v1.4') && guide.includes('それぞれ6か所'));
  assert.ok(guide.includes('チェックの切り返しルールチェンジ') && guide.includes('別の駒が王を継げます'));
  await click('戻る');
  await page.locator('.trial-study-link').click();
  await page.locator('.study-branches-link').click();
  await page.locator('.study-path').waitFor();
  assert.equal(await page.locator('.study-exercises').count(),0);
  await click('戻る');
  assert.equal(await page.locator('.study-index .study-exercises button').count(),28);
  await page.locator('.study-mate-link').click();
  await click('f2');
  await click('白 e1–f1');
  await click('h1');
  await click('g2');
  await shot('puzzle');
  await click('戻る');
  await page.locator('.study-due-link').click();
  await click('b2');
  await click('パス');
  await page.getByText('連続パスで黒の5.5目勝ち',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.local')),null);
  await shot('deadline');
  await click('戻る');
  await click('戻る');
  await page.getByRole('tab',{name:'1台で2人',exact:true}).click();
  await page.locator('.time').first().click();
  await click('始める');
  await page.locator('.pick button').filter({hasText:'リバーシ'}).click();
  const badge = page.locator('.game .trial-tag');
  await badge.waitFor();
  assert.equal(await badge.innerText(),'β'+BETA_ID.split('-b')[1]);
  const squares = 'd3 c3 e6 f6 c4 e3 f4 g5 c2 d6 e2 b4 a5'.split(' ');
  for (const [index,sq] of squares.entries()) {
    if(index<2) await page.locator('.tray button').first().click();
    if (index===squares.length-1) await page.locator('.rc button').click();
    await click(sq);
  }
  const preview=page.getByRole('dialog',{name:'チェスに変える'});
  assert.match(await preview.innerText(),/f4 P → K/);
  assert.match(await preview.innerText(),/c3 K → P/);
  await shot('crown');
  await click('確定する');
  await preview.waitFor({state:'hidden'});
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('three-rules.local'))?.game.mode==='chess');
  assert.match(await page.locator('.game .rc-head').innerText(),/15手で解禁/);
  await shot('chess');
  await page.goto(origin+'/');
  await badge.waitFor();
  // pagehide で再保存されるため、次の読み込み時だけテスト用の中断局をクリアする。
  await page.addInitScript(()=>localStorage.removeItem('three-rules.local'));
  await page.reload();
  await page.locator('.nav-battle').click();
  assert.equal(await page.getByRole('checkbox',{name:/試験版で遊ぶ/}).isChecked(),false);
  assert.deepEqual(errors,[]);
  console.log('OK guest, active rules, mate, succession at 13, resume, default mode');
  await context.close();
  await checkOpponent(browser,origin+'/?beta=1',shots);
} finally {
  await browser.close();
}
