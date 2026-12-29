// --local はビルドを一時サーバーで、引数なしは試遊先で検査する。
// 試遊先で対局相手は募集せず、端末内対局とゲスト接続だけを行う。
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { OFFICIAL_ID, RULES_VERSION } from '../packages/engine/src/edition.ts';
import { checkOpponent } from './check-opponent.mjs';
import { preview } from './play-beta.mjs';

const local = process.argv.includes('--local');
const site = local ? await preview(0,{},'apps/web/dist') : null;
const origin = site ? new URL(site.url).origin : 'https://play.mind-atlas.org';
const rev = process.argv[2] ?? execFileSync('git',['rev-parse','--short=12','HEAD'],{encoding:'utf8'}).trim();
const shots = process.env.FRONTIER_SCREENSHOTS;
const browser = await chromium.launch({ headless:true, args:['--disable-gpu'] });
const errors = [], sent = [], downloads = [];
const plain = (page,text) => page.getByText(text,{exact:true}).first();
const click = (page,name) => page.getByRole('button',{name,exact:true}).click();
const read = page=>page.evaluate(()=>JSON.parse(localStorage.getItem('three-rules.local'))?.game);
async function settled(page) {
  await page.waitForFunction(()=>!document.querySelector('.board .reveal'));
}
async function shot(p,name) {
  if (shots) {
    await settled(p);
    await p.screenshot({path:join(shots,name+'.png'),animations:'disabled'});
  }
}
async function clean(p) {
  const body = await p.locator('body').innerText();
  assert.doesNotMatch(body,/試験版|v1\.[34]|β[12]?|Play the beta|35手目まで|研究案|試案で/);
  if (p.url().includes('/cup.html')) {
    const en=await p.locator('html').getAttribute('lang')==='en';
    if (en) assert.doesNotMatch(body.replaceAll('日本語',''),/[ぁ-んァ-ヶ一-龥]/);
    assert.doesNotMatch(body,/世界大会までの道のり|小さな大会|少人数|road to the championship|small trial event|small field/i);
    assert.equal(await p.locator('.championship > section').count(),1);
    assert.equal(await p.locator('.cup-intro + footer').count(),1);
    assert.match(await p.locator('.cup-call').innerText(),en?/Claim the world title/:/世界の頂点へ/);
  }
  const overflow = await p.locator('.page:visible, .puzzle-choices, .cup-banner, .puzzle-sheet, .cup-actions, .official-choice, .game .area-actions, .puzzle-track, .cup-poster, .tabs, .cup-intro, .puzzle-pager')
    .evaluateAll(nodes=>nodes.filter(n=>n.scrollWidth > n.clientWidth+2).map(n=>[n.className,n.clientWidth,n.scrollWidth]));
  assert.deepEqual(overflow,[],JSON.stringify(overflow));
}
async function open(width,height,locale='ja-JP') {
  const p = await browser.newPage({viewport:{width,height},isMobile:width<700,hasTouch:width<700,locale});
  p.setDefaultTimeout(18000);
  // Don't change the system clipboard. Verify the exact argument passed to the Web Share API.
  await p.addInitScript(()=>Object.defineProperty(navigator,'share',{value:async data=>{window.captured=data.url;}}));
  p.on('pageerror',e=>errors.push(String(e)));
  p.on('websocket',ws=>ws.on('framesent',({payload})=>{
    const m=JSON.parse(String(payload));
    if(['seek','join','create','play','betaReply','shareAI'].includes(m.t) || m.move || m.study || m.turns) sent.push(m.t);
  }));
  p.on('response',res=>{ if(res.status()>=400 && res.url().startsWith(origin)) errors.push(res.status()+' '+new URL(res.url()).pathname); });
  await p.route('**/*',r=>{
    const url=new URL(r.request().url());
    if(url.origin!==origin) return r.abort();
    if(/\.(bin|wasm)$/.test(url.pathname))downloads.push(url.pathname);
    return r.continue();
  });
  return p;
}

async function rulebook(en) {
  const p=await open(320,665,en?'en-US':'ja-JP');
  const path=en?'/rules-en.html':'/rules.html';
  try {
    await p.goto(origin+'/?rules=1');
    const full=p.locator('.rules .rule-line a').first();
    await full.waitFor();
    assert.equal(await full.evaluate(a=>a.href),origin+path);
    await clean(p);
    await p.locator('.rules .page-head button').click();
    assert.equal(new URL(p.url()).search,'');
    await p.goto(origin+'/cup.html');
    const link=p.locator('.cup-intro small a');
    assert.equal(await link.evaluate(a=>a.href),origin+path);
    const url=origin+'/frontier-tabletop-'+(en?'en':'ja')+'.pdf';
    const pdf=await p.request.get(url);
    assert.equal(pdf.headers()['content-type'],'application/pdf');
    assert.ok((await pdf.body()).equals(readFileSync('apps/web/public'+new URL(url).pathname)));
    let connections=0;
    p.on('websocket',()=>connections++);
    await link.click();
    await p.locator('article #web').waitFor({state:'attached'});
    assert.equal(await p.locator('html').getAttribute('lang'),en?'en':'ja');
    assert.equal(await p.locator('header a[download]').evaluate(a=>a.href),url);
    assert.equal(await p.locator('article h2').count(),13);
    assert.ok((await p.locator('article h1').innerText()).includes('v'+RULES_VERSION));
    assert.equal(await p.locator('article table').count(),3);
    assert.ok((await p.locator('article [id="section-7.3"]').innerText()).includes(en?'Crown succession':'王の継承'));
    assert.equal(await p.locator('article a[href^="./?puzzle="]').count(),4);
    assert.ok(await p.evaluate(()=> Array.from(document.querySelectorAll('nav a')).every(a=>document.getElementById(a.hash.slice(1)))) );
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await clean(p);
    await shot(p,en?'book-en':'book-ja');
    await p.locator('nav a[href="#check"]').click();
    assert.equal(await p.locator(':target').getAttribute('id'),'check');
    assert.equal(connections,0);
    console.log('OK',path,'from lobby and tournament, print source, anchors, interactive examples');
  } finally { await p.context().close(); }
}

async function lobby(page) {
  const welcome = new Promise(resolve=>page.on('websocket',ws=>ws.on('framereceived',({payload})=>{
    const m = JSON.parse(String(payload));
    if(m.t==='welcome')resolve(Array.isArray(m.waiting) && !('betaWaiting' in m));
  })));
  await page.goto(origin+'/');
  await page.locator('.home .cup-banner').waitFor();
  await clean(page);
  assert.ok(await Promise.race([welcome,new Promise(resolve=>setTimeout(()=>resolve(false),12000).unref())]));
  await shot(page,'home');
  await click(page,'チュートリアル');
  for(let i=0;i<4;i++) await click(page,'次へ');
  assert.match(await page.locator('body').innerText(),/15手目/);
  await clean(page);
  await click(page,'戻る');
  await page.locator('.nav-battle').click();
  await plain(page,'ルール v'+RULES_VERSION).waitFor();
  assert.equal(await page.getByRole('checkbox').count(),0);
  await clean(page);
  await shot(page,'battle');
  await click(page,'遊び方');
  const book=await page.locator('.rules').innerText();
  for(const text of ['王の継承','8個以上','それぞれ6か所','チェックの切り返しルールチェンジ','15手目を待たずに','別の駒が王を継げます']) assert.ok(book.includes(text),text);
  await clean(page);
  await page.locator('.rules .page-head button').click();
  await page.locator('.battle .cup-banner').click();
  await page.locator('.championship').waitFor();
  assert.equal(new URL(page.url()).pathname,'/cup.html');
  await page.locator('.cup-top a').click();
  await page.locator('.battle .official-choice').waitFor();
  await page.locator('.battle .page-head button').click();
  await page.locator('.home .cup-banner').click();
  await page.locator('.championship').waitFor();
  assert.match(await page.locator('.cup-call').innerText(),/世界の頂点へ/);
  await shot(page,'world');
  await page.locator('.cup-actions a').first().click();
  await plain(page,'王の逃げ道').waitFor();
  console.log('OK guest, tutorial, rules, announcement at both entrances, two-way navigation');
}
async function puzzles(page) {
  const names=['王の逃げ道','六つ目の入口','一手で二枚','王冠の行方','返す枚数より大事なこと'];
  for(const [i,name] of names.entries()){
    await plain(page,name).waitFor();
    await clean(page);
    const choices=page.locator('.puzzle-choices button');
    await choices.nth([0,1,0,0,1][i]).click();
    await page.locator('.puzzle-solution').waitFor();
    assert.match(await page.locator('.puzzle-solution strong').innerText(),/^答え/);
    if (i===1) await plain(page,'白の候補 5か所').waitFor();
    await click(page,'問題に戻る');
    const target = [null,'e4',null,'e3','d3'][i];
    if (target) await page.locator('.cell[aria-label="'+target+'"]').click();
    else await choices.nth(1).click();
    assert.match(await page.locator('.puzzle-solution strong').innerText(),/^正解/);
    if (i===1) await click(page,'黒の候補 6か所');
    if (i>=3) assert.match(await page.locator('.puzzle-track').innerText(),/チェックメイト/);
    await clean(page);
    await click(page,'前の局面へ');
    await click(page,'次の局面へ');
    await page.locator('.public-link button').click();
    assert.equal(await page.evaluate(()=>window.captured),origin+'/?puzzle='+['escape','gate','capture','crown','bishop'][i]);
    await shot(page,'puzzle-'+(i+1));
    if(i<4) await click(page,'次の問題');
  }
  await click(page,'対戦へ進む');
  await page.locator('.official-choice').waitFor();
  for (const [path,selector] of [['?beta=1','.official-choice'],['?beta=1&challenge=2','.puzzles'],['?beta=1&challenge=27&problem=16','.puzzles']]) {
    await page.goto(origin+'/'+path);
    await page.locator(selector).waitFor();
    await clean(page);
  }
  assert.match(await page.locator('.puzzle-heading').innerText(),/王冠の行方/);
  assert.equal(await read(page),undefined);
  assert.deepEqual(downloads,[]);
  console.log('OK 5 puzzles, both branches, legal point counts, step controls, share URLs, old links');
}
async function presentation(width,height,locale) {
  const p = await open(width,height,locale);
  const en=locale==='en-US';
  let sockets=0;
  p.on('websocket',()=>sockets++);
  try {
    await p.goto(origin+'/cup.html?source=review#battle');
    await p.locator('.cup-call').waitFor();
    await clean(p);
    await shot(p,'cup-'+width);
    assert.equal(await p.locator('html').getAttribute('lang'),en?'en':'ja');
    assert.match(await p.locator('.cup-target').innerText(),en?/December 2027/:/2027年12月/);
    await p.locator('.public-link button').click();
    assert.equal(await p.evaluate(()=>window.captured),origin+'/cup.html');
    await p.locator('.cup-top button').click();
    await p.locator('html[lang="'+(en?'ja':'en')+'"] .cup-call').waitFor();
    await clean(p);
    await p.locator('.cup-top button').click();
    await p.locator('html[lang="'+(en?'en':'ja')+'"] .cup-call').waitFor();
    assert.equal(sockets,0);
    await p.locator('.cup-actions a').last().click();
    await p.locator('.official-choice').waitFor();
    await clean(p);
    await p.getByRole('tab',{name:'CPU',exact:true}).click();
    await clean(p);
    await p.locator('.trial-study-link').click();
    await p.locator('.puzzle-sheet').waitFor();
    if(en)assert.doesNotMatch(await p.locator('.puzzles').innerText(),/[ぁ-んァ-ヶ一-龥]/);
    await clean(p);
    await p.locator('.puzzle-choices button').last().click();
    await clean(p);
    console.log('OK layout',width,height,locale,'cup opens without a game connection');
  } finally { await p.context().close(); }
}

async function start(page) {
  await page.goto(origin+'/?battle=1');
  await page.getByRole('tab',{name:'1台で2人',exact:true}).click();
  await page.locator('.time').first().click();
  await click(page,'始める');
  await page.locator('.pick button').filter({hasText:'リバーシ'}).click();
  await page.locator('.game .board').waitFor();
  assert.equal(await page.locator('.game .trial-tag').count(),0);
  assert.equal((await read(page)).edition,OFFICIAL_ID);
}

async function succession(page) {
  await start(page);
  const squares = 'd3 c3 e6 f6 c4 e3 f4 g5 c2 d6 e2 b4 a5'.split(' ');
  for (const [index,sq] of squares.entries()) {
    if(index<2) await page.locator('.tray button').first().click();
    if (index===squares.length-1) await page.locator('.rc button').click();
    await click(page,sq);
  }
  const proposal=page.getByRole('dialog',{name:'チェスに変える'});
  assert.match(await proposal.innerText(),/f4 P → K/);
  assert.match(await proposal.innerText(),/c3 K → P/);
  await shot(page,'succession');
  await click(page,'確定する');
  await page.locator('.game .board.mode-chess').waitFor();
  assert.match(await page.locator('.game .rc-head').innerText(),/15手で解禁/);
  const expected=await read(page);
  await page.reload();
  await page.locator('.game .board.mode-chess').waitFor();
  assert.deepEqual(await read(page),expected);
  console.log('OK king succession, move 13, reload preserves local game');
}

async function counter(page) {
  await start(page);
  const at=sq=>page.locator('.cell[aria-label="'+sq+'"]').first().click();
  const moves='Nd3 Pc3 Rb3 Rc5 Qf6 Rf3 Bf4 Pe3 Rg3 Pg7 Nh8 Pf5 Be6 Pf7 Kf8 Pg6 Pc4 Qg8 Ph6 Ba2'.split(' ');
  for(const [i,m] of moves.entries()){
    await page.locator('.tray button').nth('KQRBNP'.indexOf(m[0])).click();
    if(i===19)await page.locator('.rc button').click();
    await at(m.slice(1));
    if(i===19)await click(page,'確定する');
  }
  await page.locator('.game .board.mode-chess').waitFor();
  await at('f8');await at('e7');await at('g8');await at('e8');
  await plain(page,'チェックを解いて切り返せます').waitFor();
  const state=await read(page);
  assert.equal(state.log.length,22);assert.equal(state.turn,'B');
  await shot(page,'check-offered');
  await page.locator('.rc button').click();
  await at('e7');await at('d6');
  await page.locator('.game .board.mode-go').waitFor();
  const next=await read(page);
  assert.equal(next.log.length,23);
  assert.equal(next.turn,'W');
  assert.equal(next.log.at(-1).change.to,'go');
  await shot(page,'after-counter');
  await page.locator('.tray button').nth(5).click();await at('a1');
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('three-rules.local'))?.game.log.length===24);
  console.log('OK move 22 Qg8-e8+, 23 Ke7-d6 to Go, 24 Pa1');
}
async function practice(page){
  await page.goto(origin+'/?puzzle=escape');
  await page.locator('.puzzle-choices button').first().click();
  await click(page,'出題図からAIに挑む');
  await page.locator('.trial-retry').getByLabel('AIの読み').selectOption('8');
  await click(page,'黒で始める');
  await plain(page,'チェックを解いて切り返せます').waitFor();
  await page.locator('.game .rc button').click();
  for (const sq of ['e7','d6']) await page.locator('.game .cell[aria-label="'+sq+'"]').click();
  await page.locator('.game .board.mode-go').waitFor();
  await page.locator('.area-near .player.active').waitFor();
  await click(page,'メニュー');
  await click(page,'研究に戻る');
  await page.locator('.puzzle-solution').waitFor();
  assert.equal(await read(page),undefined);
  assert.equal(await page.evaluate(()=>localStorage.getItem('three-rules.records')),null);
  console.log('OK practice vs. B40 from puzzle, no rated or local record');
}
try {
  if (!local) {
    const json=async path=>{const res=await browserRequest.get(origin+path);assert.ok(res.ok());return res.json();};
    const context=await browser.newContext();
    const browserRequest=context.request;
    const ver=await json('/version.json');
    const health=await json('/health');
    assert.equal(ver.revision,rev);
    assert.equal(health.edition,OFFICIAL_ID);
    assert.equal(health.rules,RULES_VERSION);
    assert.equal(health.protocol,12);
    assert.equal(health.ok,true);
    const og=await browserRequest.get(origin+'/cup-2027.png');
    assert.equal(og.headers()['content-type'],'image/png');
    assert.ok((await og.body()).equals(readFileSync('apps/web/public/cup-2027.png')));
    await context.close();
    console.log('OK live',ver.build,ver.revision,health.edition,health.rules,health.protocol);
  }
  const page=await open(375,812);
  try {
    await lobby(page);
    await puzzles(page);
    await succession(page);
  } catch (err) {
    console.log((await page.locator('body').innerText()).slice(-390));
    await shot(page,'failed');
    throw err;
  } finally { await page.context().close(); }
  for (const layout of [[320,568,'en-US'],[390,844,'ja-JP'],[1280,840,'en-US']]) await presentation(...layout);
  for (const en of [true,false]) await rulebook(en);
  const demo=await open(375,812);
  await counter(demo);
  await demo.context().close();
  const explanation=await open(375,812);
  await practice(explanation);
  await explanation.context().close();
  assert.deepEqual(sent,[]);
  assert.deepEqual(errors,[]);
  await checkOpponent(browser,origin+'/?battle=1',shots,local);
  console.log('OK release client; no public match, invite, move, feedback or AI game was submitted.');
} finally {
  await browser.close();
  if(site)await site.close();
}
