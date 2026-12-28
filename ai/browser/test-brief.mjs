// 対局結果と切り離した表示テスト。人工標本はブラウザ内だけで作り、保存しない。
import {strict as assert} from 'node:assert';
import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
const browser=await chromium.launch({headless:true,args:['--disable-gpu']});
try {
  const errors=[];
  const page=await browser.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url())});
  const view=async()=>{
    for (const width of [375,950]) {
      await page.setViewportSize({width,height:850});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      for(const b of await page.locator('nav button').all()) {
        await b.click();
        const opts=await page.locator('#which option').evaluateAll(list=>list.map(o=>o.value));
        for(const k of opts){
          await page.locator('#which').selectOption(k);
          assert.equal(await page.locator('.bar').count(),6);
          assert.equal(await page.locator('.gap tbody tr').count(),3);
          await page.locator('#result details').evaluateAll(nodes=>nodes.forEach(n=>{n.open=true}));
          assert.doesNotMatch(await page.locator('body').innerText(),/undefined|NaN/);
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        }
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.deepEqual(errors,[]);
    }
  };
  await page.goto(new URL('../data/service-300k/overview.html',import.meta.url).href);
  if(process.env.FRONTIER_SCREENSHOTS) {
    for(const width of [375,950]) {
      await page.setViewportSize({width,height:940});
      await page.screenshot({path:process.env.FRONTIER_SCREENSHOTS+'/summary-'+width+'.png'});
    }
  }
  if(await page.evaluate(()=>!!d.audit)){
    assert.deepEqual(await page.evaluate(()=>[d.verified,d.audit.total.games,d.audit.independent.games,d.audit.web.games]),
      [300000,300000,84000,108840]);
    await page.locator('#checks summary').click();
    assert.equal(await page.locator('#checks tbody tr').count(),9);
    assert.match(await page.locator('#checks').innerText(),/108,840局/);
    assert.match(await page.locator('#conclusion').innerText(),/84,000局/);
    assert.equal(await page.locator('#compare tbody tr').count(),3);
    assert.match(await page.locator('#compare').innerText(),/256回\s+56\.08%\s+48\.18%\s+47\.14%\s+8\.94/);
    await page.locator('button[data-id="final256"]').click();
    await page.locator('#initiative summary').click();
    assert.match(await page.locator('#initiative').innerText(),/阻止できたのに許した\s+2,258/);
    assert.match(await page.locator('#transfer').innerText(),/\+4\.36ポイント/);
  }
  const scan16=page.locator('button[data-id="scan16"]');
  if (await scan16.count() && await page.evaluate(()=>Boolean(d.pages.scan16.choices['base-check'].routes))){
    await scan16.click();
    await page.locator('#which').selectOption('base-check');
    await page.locator('.paths summary').click();
    const grids=page.locator('.paths table');
    assert.equal(await grids.count(),3);
    assert.match(await grids.nth(0).innerText(),/977\s+617\s+6\s+0/);
    assert.match(await grids.nth(1).innerText(),/1,600\s+1,102\s+492\s+6/);
    assert.match(await grids.nth(2).innerText(),/67\.38%\s+74\.66%（667局）\s+62\.14%（927局）/);
  }
  if (await page.evaluate(()=>!!d.decisions.final3?.prevention)){
    assert.match(await page.locator('#compare').innerText(),/3回\s+50\.49%\s+52\.27%\s+56\.06%\s+5\.58/);
    await page.locator('button[data-id="final3"]').click();
    await page.locator('#result details').evaluateAll(nodes=>nodes.forEach(n=>{n.open=true}));
    const content=await page.locator('#result').innerText();
    for (const label of ['56.06%','3,297局','リバーシを続けて防げる','3,091','985局','34.43%','18,585局面','2,218']) {
      assert.ok(content.includes(label),label);
    }
    if (await page.evaluate(()=>!!d.decisions.final3.gain))
      assert.match(content,/置く駒から選び直せる\s+52\.24%\s+61\.88%\s+46\.63%/);
  }
  if (await page.evaluate(()=>!!d.decisions.final64?.periods)) {
    assert.match(await page.locator('#compare').innerText(),/64回\s+54\.30%\s+50\.05%\s+52\.14%\s+4\.25/);
    await page.locator('button[data-id="final64"]').click();
    await page.locator('#result details').evaluateAll(nodes=>nodes.forEach(n=>{n.open=true}));
    const text=await page.locator('#result').innerText();
    assert.match(text,/35 \/ 1,764.*34 \/ 1,764/);
    assert.match(text,/102,017\s+5,453\s+5\.35%/);
    const mix=page.locator('#mix-table');
    assert.match(await mix.innerText(),/17\.14%.*20%未満/);
    await page.locator('#mix-pick').fill('100');
    assert.match(await mix.innerText(),/0\.02%.*20%未満/);
    await page.locator('#favorite').selectOption('0');
    assert.match(await mix.innerText(),/54\.30%/);
    if(await page.locator('#extra-turn').count()){
      assert.match(text,/2,961局.*2,923局.*2,421局/);
      const output=page.locator('#extra-data');
      assert.match(await output.innerText(),/3,601 → 2,193局/);
      assert.match(await output.innerText(),/1,408局\s+2,037局/);
      await page.locator('#extra-turn').selectOption('5');
      assert.match(await output.innerText(),/3,601 → 3,023局/);
      await page.locator('#extra-check').check();
      assert.match(await output.innerText(),/3,601 → 2,248局/);
      await page.locator('#extra-turn').selectOption('1');
      assert.match(await output.innerText(),/3,601 → 0局/);
    }
  }
  if(await page.evaluate(()=>!!d.special.special)){
    assert.match(await page.locator('#secondary').innerText(),/チェス 対 囲碁\s+41\.86%.*34\.67%\s+47\.06%/);
  }
  if(await page.evaluate(()=>!!d.special.first)){
    const choice=await page.locator('#first-choice').innerText();
    assert.match(choice,/温存する\s+826\s+45\.16%\s+10\.77%\s+30\.21%\s+25\.79%/);
    assert.match(choice,/\+19\.37ポイント/);
  }
  if (await page.locator('#work').isVisible()) {
    await page.locator('#work summary').click();
    assert.ok(await page.locator('#allocation tr').count()>1);
    assert.doesNotMatch(await page.locator('#allocation').innerText(),/undefined|NaN|\.exe|[A-Z]:[\\/]/);
  }
  assert.equal(await page.locator('#parts>.part,#parts>div').count(),9);
  await view();
  if(process.env.FRONTIER_SCREENSHOTS)
    await page.screenshot({path:process.env.FRONTIER_SCREENSHOTS+'/report.png',fullPage:true});
  const template=readFileSync(new URL('service-brief.html',import.meta.url),'utf8');
  const range=v=>({n:100,worst:v,best:v,lo:v-.03,hi:v+.03,mid:v});
  const stats={length:[[1,2,3],[1,2,3],[1,2,3]],access:{games:15,no_offer:3},count:[10,32,58],
    draws:2,short:7,first_switch:[2,4,6,8,10],after_last:[3,5,7,9,11],
    precision:{first:[.39,.48,.61].map(range),final:[.08,.30,.62].map(range),cut:[0,0,0],
      diff:[[0,1,-.09],[0,2,-.22],[1,2,-.13]].map(([a,b,z])=>({a,b,...range(z)})),
      check:{normal:{passed:false},extreme:{passed:false}}},escape:{avoided:12,saved_wins:7}};
  const mock={choices:{'base-check':stats,'entry4-ordinary':stats},
    assess:{lift:.082,judge:{},length:{}},pairs:{}};
  const transfer={test_games:100,random:range(.49),global:range(.51),self:range(.53),match:range(.54),match_vs_self:range(.01)};
  const d={status:'TEST',time:'2026-01-01T00:00',sum:200,verified:100,protocol:'TEST',
    stages:['scan3','final3'].map(name=>({name,title:name,goal:300,verified:100,stored:200})),
    pages:{scan3:mock,final3:{...mock,controls:transfer}},transfer,selected:{one:['base-check']},decisions:{final3:{tail:{mean:5},last:{options:.2}}},
    special:{special:{'0-2':{left:range(.46),first_own:range(.55)}},policy:{payoff:Array(4).fill(Array(4).fill(range(.5)))}}};
  // setContent では前ページの変数が残るため、文書を一度破棄。
  await page.goto('about:blank');
  await page.setContent(template.replace('/*DATA*/',JSON.stringify(d)));
  await view();
  assert.match(await page.locator('body').innerText(),/22.00ポイント/);
  assert.match(await page.locator('#transfer').innerText(),/\+1.00ポイント/);
  assert.match(await page.locator('#result').innerText(),/相手のAIを知ると/);
  assert.equal(await page.locator('#secondary section').count(),3);
  console.log('Local report and layout fixtures OK, 375/950, all options, no requests');
}finally{await browser.close()}
