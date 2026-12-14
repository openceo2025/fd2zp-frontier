// 自分で起動したテスト専用サーバーと一時的な2つのブラウザで、試験版だけを通す。
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { join } from 'node:path';
import { preview } from './play-beta.mjs';

const shots = process.env.FRONTIER_SCREENSHOTS;
const app = await preview(0, { toss: () => true });
const engine = await import('@three-rules/engine');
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
  for (const el of await p.locator('.trial-choice, .trial-review, .game .area-board, .game .rc, .study-board, .study-stops, .study-nav').all()) {
    const b = await el.boundingBox();
    if (!b) continue;
    assert.ok(b.x >= box.x - 2 && b.x+b.width <= box.x+box.width+2 && b.width <= viewport.width+2, JSON.stringify(b));
  }
}
try {
  const a = await page(360,800);
  await a.goto(app.url);
  assert.equal(await a.getByRole('checkbox').isChecked(), true);
  await fits(a);
  await shot(a,'beta-choose');
  await click(a,'ルール');
  await text(a,'試験版の遊び方');
  assert.ok(!(await a.locator('.rules').innerText()).includes('35手目までに必ず'));
  await click(a,'戻る');
  await a.locator('.trial-study-link').click();
  await fits(a);
  await shot(a,'study-start');
  await a.locator('.study-due-link').click();
  await text(a,'3手以内に、囲碁で勝てますか？');
  await fits(a);
  await shot(a,'due-start');
  await click(a,'b8');
  await text(a,'最善同士で白の34石勝ち。');
  await click(a,'終局');
  await fits(a);
  await shot(a,'due-reversi');
  await click(a,'別の手を試す');
  await click(a,'f6');
  await text(a,'白が置ける点は2か所。');
  await click(a,'別の手を試す');
  await click(a,'b2');
  await text(a,'白はパス。黒の次の一手は？');
  await click(a,'パス');
  await text(a,'連続パスで黒の5.5目勝ち');
  await fits(a);
  await shot(a,'due-win');
  await click(a,'戻る');
  console.log('OK deadline, Reversi line, alternatives, two passes at 360px');
  await a.locator('.study-mate-link').click();
  await fits(a);
  await shot(a,'mate-start');
  await click(a,'g2');
  await a.locator('.mate-message').waitFor();
  await click(a,'f2');
  await click(a,'白 e1–d1');
  await click(a,'f2');
  await click(a,'f1');
  await click(a,'R');
  await click(a,'白 e1–f1');
  await click(a,'h1');
  await click(a,'g2');
  await text(a,'正解！　全ての応手を詰ませました');
  await fits(a);
  await shot(a,'mate-done');
  await click(a,'初手に戻る');
  await click(a,'答えを見る');
  await text(a,'詰みの手順');
  await click(a,'戻る');
  console.log('OK prototype mate, both replies and promotion');
  await text(a, 'β1　1 / 6');
  await click(a,'温存する');
  await click(a,'2手');
  await a.locator('.study-guess button').first().click();
  await click(a,'3手');
  await click(a,'まだ不明');
  await click(a,'5手');
  await a.locator('.study-guess button').nth(1).click();
  assert.equal(await a.locator('.study-reading span').count(),3);
  await shot(a,'study-guesses');
  await click(a,'今、変える');
  await click(a,'終局');
  assert.equal(await a.locator('.study-guess').count(),0);
  await click(a,'2手');
  assert.equal(await a.locator('.study-guess').count(),0);
  await click(a,'終局');
  await shot(a,'study-finish');
  await click(a,'この選択の直後からCPUと指す');
  await a.locator('.game').waitFor();
  await click(a,'メニュー');
  await click(a,'研究に戻る');
  await a.locator('.switch-study').click();
  await text(a,'v1.3　1 / 6');
  assert.equal(await a.locator('.study-reading').count(),0);
  await click(a,'戻る');
  console.log('OK study, compare moves, play from branch');
  await tab(a,'友だち');
  await time(a);
  const code = (await a.locator('.code').innerText()).trim();
  assert.equal(code.length,5);
  const b = await page(390,844);
  await b.goto(app.url+'#'+code);
  assert.equal(await b.locator('.join input').inputValue(),code);
  await click(b, '参加する');
  await a.locator('.pick button').filter({hasText:'チェス'}).click();
  await a.locator('.game .trial-tag').waitFor();
  await a.locator('.rc button').click();
  await click(a,'e2');
  await click(a,'e4');
  await b.locator('button.pass').filter({hasText:'パス'}).click();
  await a.locator('button.pass').filter({hasText:'パス'}).click();
  await click(a,'終局する');
  await click(a,'感想を残す（任意）');
  const review=a.locator('.trial-review');
  await fits(a);
  await shot(a,'beta-review');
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
  const c = await page(360,720);
  await c.goto(app.url);
  await tab(c, '1台で2人');
  await time(c);
  await click(c, '始める');
  await c.locator('.pick button').filter({hasText:'リバーシ'}).click();
  await c.locator('.game .trial-tag').waitFor();
  let s=engine.newGame('reversi',engine.BETA_ID);
  // 2手目で王が隣接。22手目に白黒13枚ずつとなり、王冠を渡してチェスに入れる。
  const squares='d3 c3 e6 f6 c4 e3 f4 g5 c2 d6 e2 b4 a5 c5 b6 f1 h6 g3 g7 c1 h2 g4'.split(' ');
  let reached=false;
  for (let i=0;i<squares.length;i++) {
    const m={type:'place',kind:i<2?'K':'P',at:engine.parseSquare(squares[i])};
    const after=engine.applyMove(s,m);
    if(m.kind==='K') await c.locator('.tray button').first().click();
    if(after.stage==='change') await c.locator('.rc button').click();
    await click(c,engine.squareName(m.at));
    if(after.stage==='change') {
      const dlg=c.getByRole('dialog',{name:'チェスに変える'});
      await dlg.waitFor();
      assert.match(await dlg.innerText(), /→ K/);
      await shot(c,'beta-crown');
      await click(c,'戻る');
      await click(c,engine.squareName(m.at));
      await click(c,'確定する');
      await c.locator('.game .rc-off, .game .rc').first().waitFor();
      await fits(c);
      await shot(c,'beta-game');
      reached=true;
      console.log('OK local crown at move',i+1);
      break;
    }
    s=after;
  }
  assert.ok(reached);
  const local=await page(375,750);
  await local.addInitScript(() => { Math.random = () => .25; });
  await local.goto(app.url);
  await tab(local,'CPU');
  const trained=local.getByRole('checkbox',{name:/自己対局AIに挑む/});
  if (await trained.count() && await local.locator('meta[name="frontier-lab"]').count()) {
    await trained.check();
    await local.getByText(/最後まで同じAI/).waitFor({timeout:50000});
    await local.getByRole('radio',{name:'ふつう'}).click();
    await shot(local,'beta-ai');
    await fits(local);
    await time(local);
    await local.locator('.pick button').filter({hasText:'チェス'}).click();
    await local.locator('.game .trial-tag').waitFor();
    await click(local,'e2');
    const api=local.waitForResponse((res)=>res.url().endsWith('/practice/move'),{timeout:30000});
    await click(local,'e4');
    const response=await api;
    assert.equal(response.status(),200);
    assert.equal(response.request().postDataJSON().sims,64);
    assert.ok(Number.isInteger((await response.json()).move));
    await local.waitForFunction(() => JSON.parse(localStorage.getItem('three-rules.local'))?.game.log.length===2);
    await shot(local,'beta-ai-turn');
    console.log('OK trained opponent, 64 searches');
  }
  const en=await page(1280,850,'en-US');
  await en.goto(app.url);
  await text(en,'Play the beta');
  await fits(en);
  await shot(en,'beta-en');
  assert.deepEqual(errors,[]);
  console.log('OK English and narrow layout');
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
