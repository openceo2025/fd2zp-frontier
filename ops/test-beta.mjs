// 2つのブラウザから参加。棋譜・感想はメモリ内に隔離したテストサーバーだけへ送る。
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { join } from 'node:path';
import { preview } from './play-beta.mjs';

const shots = process.env.FRONTIER_SCREENSHOTS;
const app = await preview(0, { toss: () => true }, 'apps/web/dist');
const browser = await chromium.launch({ headless: true, args: ['--disable-gpu'] });
const pages = [], errors = [];
const shot = async (p, name) => {
  if (shots) await p.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' });
};
async function page(width, height, locale = 'ja-JP') {
  const ctx = await browser.newContext({ viewport: { width, height }, locale, isMobile: width < 500, hasTouch: width < 500 });
  const p = await ctx.newPage();
  pages.push(p);
  p.setDefaultTimeout(11000);
  p.on('pageerror', e => errors.push(String(e)));
  await p.route('**/*', route => new URL(route.request().url()).origin === new URL(app.url).origin
    ? route.continue() : route.abort());
  return p;
}
const click = (p, label) => p.getByRole('button', { name: label, exact: true }).click();
const text = (p, label) => p.getByText(label, { exact: true }).first().waitFor();
const tab = (p, label) => p.getByRole('tab', { name: label, exact: true }).click();
const time = p => p.locator('.time').first().click();
async function fits(p) {
  const box = await p.locator('#root').boundingBox();
  const viewport = p.viewportSize();
  for (const el of await p.locator('.trial-choice, .trial-review, .game .area-board, .game .rc, .trial-rematch, .study-board, .study-stops, .study-nav').all()) {
    const b = await el.boundingBox();
    if (!b) continue;
    assert.ok(b.x >= box.x - 2 && b.x+b.width <= box.x+box.width+2 && b.width <= viewport.width+2, JSON.stringify(b));
  }
}
try {
  const a = await page(360,800);
  await a.goto(app.url);
  await a.locator('.official-choice').waitFor();
  assert.equal(await a.getByRole('checkbox').count(),0);
  await fits(a);
  await tab(a,'友だち');
  await time(a);
  const code = (await a.locator('.code').innerText()).trim();
  const manual=a.locator('.public-link');
  await a.evaluate(()=>{
    Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{throw new DOMException('Canceled','AbortError');}});
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw new Error('Clipboard blocked');}}});
  });
  await click(a,'招待リンクを送る');
  assert.equal(await manual.locator('input').count(),0);
  await a.evaluate(()=>Object.defineProperty(navigator,'share',{value:undefined}));
  await click(a,'招待リンクを送る');
  const invite=await manual.locator('input').inputValue();
  assert.equal(invite,new URL('./#'+code,app.url).href);
  assert.equal(code.length,5);
  const b = await page(390,844);
  await b.goto(invite);
  await b.locator('.official-choice').waitFor();
  assert.match(await b.locator('.official-choice').innerText(),/各手の時間/);
  assert.equal(new URL(b.url()).hash,'');
  assert.equal(await b.locator('.join input').inputValue(),code);
  await click(b, '参加する');
  await a.locator('.pick button').filter({hasText:'チェス'}).click();
  await a.locator('.game .board').waitFor();
  await a.locator('.rc button').click();
  await click(a,'e2');
  await click(a,'e4');
  await b.locator('button.pass').filter({hasText:'パス'}).click();
  await a.locator('button.pass').filter({hasText:'パス'}).click();
  await click(a,'終局する');
  await click(a,'感想を残す（任意）');
  const review=a.locator('.trial-review');
  await fits(a);
  await shot(a,'official-review');
  const send=review.getByRole('button',{name:'感想を送る'});
  assert.equal(await send.isDisabled(),true);
  await review.locator('.trial-score').first().getByRole('button',{name:'5'}).click();
  await review.locator('select').nth(0).selectOption('true');
  await review.locator('select').nth(1).selectOption('1');
  await review.getByLabel('その時に予想した結果').selectOption('W');
  const understood=review.getByLabel('切り替えの意味が分かったのは？');
  assert.equal(await understood.locator('option[value="3"]').count(),0);
  await understood.selectOption('2');
  await review.locator('.trial-score').last().getByRole('button',{name:'3'}).click();
  await send.click();
  await text(a,'感想を受け取りました。ありがとうございます');
  assert.equal(await b.getByText('感想を受け取りました。ありがとうございます').count(),0);
  await click(b,'感想を残す（任意）');
  await b.locator('.trial-review select').nth(1).selectOption('0');
  await click(b,'感想を送る');
  await text(b,'感想を受け取りました。ありがとうございます');
  console.log('OK invite, private feedback, mobile');
  const swap = p => p.locator('.trial-rematch button').filter({hasText:'先後を替えて再戦'});
  await text(a,'チェスから・あなたが後手');
  await text(b,'チェスから・あなたが先手');
  await fits(a);
  await shot(a,'official-reverse');
  await swap(a).click();
  await text(b,'相手は先後を替えて再戦を希望しています');
  await click(b,'通常の再戦（先手は抽選）');
  await text(a,'相手は通常の再戦を希望しています');
  await click(b,'再戦の申込みを取り消す');
  await text(a,'相手の返事を待っています');
  await swap(b).click();
  await b.locator('.game .rc button').waitFor();
  await click(b,'e2');
  await click(b,'e4');
  await a.locator('.game .rc button').waitFor();
  await click(a,'e7');
  await click(a,'e5');
  await b.locator('.game .rc button').waitFor();
  console.log('OK reversed seats and same opening, competing offers, cancellation and play');
  await click(b,'投了'); await click(b,'投了する');
  const assign=p=>p.locator('.trial-rematch button').filter({hasText:'開始種目と先後を抽選'});
  await assign(a).click();
  await text(b,'相手は開始と先後の抽選を希望しています');
  await fits(b);await shot(b,'official-assigned');
  await click(a,'再戦の申込みを取り消す');
  await text(b,'両者が同じ再戦を選ぶと始まります');
  await assign(b).click();
  await text(a,'相手は開始と先後の抽選を希望しています');
  await assign(a).click();
  await a.locator('.trial-rematch').waitFor({state:'detached'});
  for (const p of [a,b]) {
    await p.locator('.game .board').waitFor();
    assert.equal(await p.locator('.pick button').count(),0);
    await fits(p);
  }
  await click(a,'投了'); await click(a,'投了する');
  await b.locator('.game .result').waitFor();
  console.log('OK consent to an assigned opening, cancel, two-party rematch and short exit');
  assert.deepEqual(errors, []);
} catch(e) {
  for(const [i,p] of pages.entries()) {
    console.log(i,(await p.locator('body').innerText()).slice(-340));
    await shot(p,'failed-'+i);
  }
  throw e;
} finally {
  for (const p of pages) await p.context().close();
  await browser.close();
  await app.close();
}
