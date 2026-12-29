// 先手だけ固定して、白に一手も指示せず、端末AIに最初から応じさせる。
// β1専用の練習盤で同じ棋譜を確かめる。旧版のビルドには --beta1-live も指定できる。
import { chromium } from 'playwright-core';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
const practice=process.argv.includes('--practice') || !process.argv.includes('--beta1-live');
const url=process.argv.slice(2).find(q=>q.startsWith('http')) ||
  'https://play.mind-atlas.org/?beta=1&'+(practice?'challenge=6':'ai=2');
const folder=process.env.FRONTIER_SCREENSHOTS;
const browser=await chromium.launch({headless:true,args:['--disable-gpu']});
const ctx=await browser.newContext({viewport:{width:390,height:850},isMobile:true,hasTouch:true,locale:'ja-JP'});
const p=await ctx.newPage();
p.setDefaultTimeout(25000);
const click=name=>p.getByRole('button',{name,exact:true}).click();
const snap=async name=>{ if(folder) await p.screenshot({path:join(folder,'initial-'+name+'.png'),animations:'disabled'}); };
const errors=[],sent=[];
const black='Pc4 Pd3 Pf6 Pe2 Pc2 Pb2 Bd6 Rb1 Rd8 Bd7 Nc6 Qc8 Nb6 Kg6'.split(' ');
const white='P@c3 P@c5 P@e3 R@f1 R@c1 K@e6 Q@a1 P@e7 N@f8 P@c7 N@b5 P@b7 P@g7 Bd7-e8'.split(' ');
try {
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname!=='/key')sent.push(r.url());});
  p.on('websocket',w=>w.on('framesent',({payload})=>{
    const data=JSON.parse(String(payload));
    if(data.move||data.turns||data.t==='play')sent.push(data.t);
  }));
  if(!practice) await p.addInitScript(()=>{Math.random=()=>.25});
  await p.goto(url);
  if(practice) {
    await p.getByText('黒12枚、白18枚。ここから勝てますか？',{exact:true}).waitFor();
    await snap('trial');
    await click('初手からA50に挑む');
  }else{
    await p.getByRole('checkbox',{name:/自己対局AIに挑む.*A50/}).check();
    await p.getByRole('radio',{name:'つよい'}).click();
    await p.getByRole('status').filter({hasText:'256'}).waitFor({timeout:60000});
    await p.locator('.time').nth(1).click();
    await p.locator('.pick button').filter({hasText:'リバーシ'}).click();
  }
  await p.getByText('AI A50 · 256',{exact:true}).waitFor();
  assert.equal(await p.locator('.game .trial-tag').innerText(),'β1');
  const log=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('three-rules.local'))?.game.log);
  for(const [i,piece] of black.entries()) {
    const kind=piece[0],sq=piece.slice(1);
    if(i===13) await snap('read');
    await p.locator('.tray button').nth('KQRBNP'.indexOf(kind)).click();
    if(i===13) await p.locator('.game .rc button').click();
    await click(sq);
    if(i===13) {
      const yes=p.getByRole('button',{name:'確定する',exact:true});
      if(await yes.count()) {await snap('switch');await yes.click();}
    }
    if(practice) {
      await p.waitForFunction(n=>document.querySelector('.ply-now')?.textContent==='β1'+n+'手目',2*i+3);
      assert.ok(!(await log()));
      continue;
    }
    await p.waitForFunction(n=>(JSON.parse(localStorage.getItem('three-rules.local'))?.game.log.length??0)>=n,2*i+2);
    const history=await log();
    const last=history.at(-1),own=history.at(-2);
    assert.equal(history.length,2*i+2);
    assert.equal(own.text,kind+'@'+sq);
    assert.equal(last.text,white[i]);
    assert.equal(own.change?.to,i===13?'chess':undefined);
    assert.equal(last.change?.to,undefined);
    console.log(history.length,own.text,last.text);
  }
  await snap('finish');
  await click('d8');await click('e8');
  await p.locator('.result').getByText('チェス・チェックメイト').waitFor();
  assert.equal(await p.locator('.result h2').innerText(),'勝ち');
  await snap('won');
  if(practice) {
    await p.getByText('実戦と同じ手順で詰みました。',{exact:true}).waitFor();
    await click('棋譜をたどる');
    await click('P@g6');
    await p.getByText(/白の合法手は56通り/).waitFor();
    await p.locator('.trial-duel .study-board').evaluate(async board=>{
      await Promise.allSettled(board.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished));
    });
    await snap('pawn');
    await click('K@g6');
    await p.getByText(/d8のルークの王手/).waitFor();
    await snap('king');
    await click('1手進む');
    await p.getByText(/黒王がf7/).waitFor();
    await click('1手進む');
    await p.getByText(/c8のクイーン/).waitFor();
    await click('挑戦に戻る');
    await click('27手目から指す');
    await p.getByText('AI A50 · 256',{exact:true}).waitFor();
    await p.locator('.tray button').nth(0).click();
    await p.locator('.game .rc button').click();
    await click('g6');
    await click('確定する');
    await p.getByText('Bd7-e8',{exact:true}).waitFor();
    await click('d8');await click('e8');
    await p.getByText('実戦と同じ手順で詰みました。',{exact:true}).waitFor();
    assert.ok(!(await log()));
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(sent,[]);
  console.log('OK 29 plies vs A50 at 256 from the initial board, all replies checked, no moves sent');
}catch(e){
  await snap('failed');
  console.error((await p.locator('body').innerText()).slice(-470),errors,sent);
  throw e;
}finally{await browser.close()}
