// npm run campaign — the same playable board and crest as the site, with a verified QR.
// Local artwork only. No messages, entry forms, funding or requests to the site being advertised.
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from './play-beta.mjs';
import { tabletop } from './tabletop.mjs';

const destination = new URL(process.env.FRONTIER_PUBLIC_ORIGIN || 'https://play.mind-atlas.org');
assert.equal(destination.href, destination.origin + '/');
assert.equal(destination.protocol, 'https:');
const directory = 'dist/campaign';
mkdirSync(directory, {recursive: true});
function python(code, arg) {
  const result = spawnSync(process.env.FRONTIER_PYTHON || 'python', ['-X','utf8','-B','-c',code,arg], {
    encoding: 'utf8', windowsHide: true, env: { ...process.env, OPENCV_OPENCL_RUNTIME:'disabled' },
  });
  if (result.status !== 0) throw Error(result.stderr || String(result.error));
  return result.stdout.trim();
}
const url = new URL('cup.html', destination).href;
const puzzleUrl = new URL('?puzzle=escape', destination).href;
function qr(href) {
  // The SVG quiet zone belongs to the symbol, even on a dark card.
  const grid = JSON.parse(python(`
import cv2,json,sys
cv2.setNumThreads(1)
p=cv2.QRCodeEncoder_Params()
p.correction_level=cv2.QRCodeEncoder_CORRECT_LEVEL_M
print(json.dumps(cv2.QRCodeEncoder_create(p).encode(sys.argv[1]).tolist()))
`, href));
  const n = grid.length + 8;
  const d = grid.flatMap((row,y) => row.map((bit,x) => bit === 0 ? 'M'+(x+4)+' '+(y+4)+'h1v1h-1z' : '')).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+n+' '+n+'" shape-rendering="crispEdges"><path fill="white" d="M0 0H'+n+'V'+n+'H0Z"/><path fill="#03121f" d="'+d+'"/></svg>';
}
function verify(path, href) {
  const read = python(`
import cv2,sys,numpy as np
cv2.setNumThreads(1)
if sys.argv[1].endswith('.pdf'):
    import fitz
    doc=fitz.open(sys.argv[1])
    assert len(doc)==1 and max(block[3] for block in doc[0].get_text("blocks")) < doc[0].rect.height-21
    assert ("賞金" if "ja.pdf" in sys.argv[1] else "prizes") in doc[0].get_text()
    assert any(a.get('uri')==${JSON.stringify(href)} for a in doc[0].get_links())
    page=doc[0].get_pixmap(dpi=150,colorspace=fitz.csGRAY)
    img=np.frombuffer(page.samples,np.uint8).reshape(page.height,page.width)
else:
    img=cv2.imread(sys.argv[1],cv2.IMREAD_GRAYSCALE)
print(cv2.QRCodeDetector().detectAndDecode(img)[0])
`,path);
  assert.equal(read,href,path);
  console.log('Verified QR',path,read);
}
const cupQr = qr(url);
const problemQr = qr(puzzleUrl);
const site = await preview(0,{},'apps/web/dist');
const browser = await chromium.launch({headless:true,args:['--disable-gpu']});
try {
  await tabletop(browser,directory,destination,qr,python);
  if (!process.argv.includes('--tabletop')) await renderCampaign();
} finally {
  await browser.close();
  await site.close();
}

async function renderCampaign(){
  const page = await browser.newPage({viewport:{width:1200,height:1380}, locale:'ja-JP'});
  page.setDefaultTimeout(10000);
  // No extra font downloads or player identity are needed to print these.
  await page.route('https://**/*',route=>route.abort());
  const load = async path => page.goto(new URL(path,site.url).href);
  await load('/cup.html');
  const source = async selector => page.locator(selector).first().evaluate(e=>e.outerHTML);
  const crest = await source('.cup-mark');
  const hero = await source('.hero-board');
  await load('/?puzzle=escape');
  await page.getByText('王の逃げ道',{exact:true}).waitFor();
  const board = await source('.puzzle-board .board');
  assert.equal((board.match(/class="cell\b/g)||[]).length,64);
  // Keep the board stylesheet from the release build and use it for the static diagrams.
  await page.addStyleTag({content:readFileSync(new URL('./campaign.css',import.meta.url),'utf8')});
  await page.evaluate(() => {
    document.getElementById('root').style.display = 'none';
    document.body.append(Object.assign(document.createElement('main'),{id:'art'}));
  });
  const art = page.locator('#art');
  const render = async (name, html, lang='ja') => {
    await art.evaluate((e,[c,markup,lang])=>{
      e.className=c;
      e.innerHTML=markup;
      document.documentElement.lang=lang;
    },[name,html,lang]);
    await page.evaluate(async()=> {
      await document.fonts.ready;
      const imgs = [...document.querySelectorAll('#art *')].map(el=>getComputedStyle(el).backgroundImage);
      await Promise.all([...new Set(imgs)].filter(v=>v.startsWith('url("')).map(async v=>{
        const image = new Image();
        image.src=v.slice(5,-2);
        await image.decode();
      }));
    });
    const overflow = await art.evaluate(e=>Array.from(e.querySelectorAll('h1,h2,p,aside,section,footer,header,div:not(.field)'))
      .filter(x=>!x.closest('.board,.hero-board') && (x.scrollWidth>x.clientWidth+2 || x.scrollHeight>x.clientHeight+2)).map(x=>x.outerHTML.slice(0,100)));
    assert.deepEqual(overflow,[],name+' overflow');
    const gap = await art.evaluate(e=>e.getBoundingClientRect().bottom-e.lastElementChild.getBoundingClientRect().bottom);
    if(name !== 'open-graph') assert.ok(gap>=32, name+' '+lang+' bottom margin '+gap);
  };
  const og = join(directory,'cup-2027.png');
  await render('open-graph',`
    <header>${crest}<span>FD2ZP FRONTIER</span></header>
    <section><p>第 1 回</p><h1>フロンティア<br>世界大会</h1>
    <h2>Frontier World Championship</h2>
    <div class="when">2027年12月 開催目標</div>
    <p class="target">TARGET &nbsp; DECEMBER 2027</p></section>
    ${hero}
  `);
  await art.screenshot({path:og,animations:'disabled'});
  const png = readFileSync(og);
  assert.equal(png.readUInt32BE(16),1200);
  assert.equal(png.readUInt32BE(20),630);
  // The share preview contains no QR or deployment address. Keep it stable across domain changes.
  copyFileSync(og,'apps/web/public/cup-2027.png');
  for (const lang of ['ja','en']) {
    const ja=lang==='ja';
    const title = ja?'第1回 フロンティア世界大会':'Frontier World Championship';
    const date = ja?'2027年12月 開催目標':'Target · December 2027';
    const question = ja?'この王、どう逃がす？':'Can you save the king?';
    const lead = ja?'白のクイーンがチェック。黒王は e7 から d6 へ。<br>次の一手で詰まされないためには？':'White gives check. Black’s king has just one escape, from e7 to d6. How can Black avoid mate on White’s next move?';
    const answers = ja?['チェスを続ける','囲碁に切り替える']:['Stay in chess','Switch to Go'];
    const options = answers.map((o,i)=>'<span><b>'+(i===0?'A':'B')+'</b>'+o+'</span>').join('');
    const label = ja?'黒番　／　23手目':'BLACK TO MOVE   /   MOVE 23';
    const notice = ja?'開催日・形式・賞金は未定です。参加や支援金の受け付けはまだ行っていません。':'Dates, format and prizes are undecided. Registration and contributions are not open.';
    await render('flyer',`
      <header>${crest}<div><p>FD2ZP FRONTIER &nbsp; / &nbsp; 2027</p><h1>${title}</h1><h2>${date}</h2></div></header>
      <p class="about">${ja?'チェス、囲碁、リバーシを一枚の盤で。指した直後にルールを変えられるのは1人1回。盤上の駒は、そのまま次のゲームへ。':'Chess, Go and Reversi on one board. Each player may switch the rules once, just after a move. The pieces stay on the board.'}</p>
      <section>
        <p class="tag">01 &nbsp; / &nbsp; ${label}</p>
        <h2>${question}</h2><p class="lead">${lead}</p>
        ${board}
        <div class="options">${options}</div>
      </section>
      <footer>
        <a href="${url}">${cupQr}</a>
        <div><h2>${ja?'答えは、盤の上で。':'Find out on the board.'}</h2>
        <p>${ja?'QRコードで大会予告を開き、「大会の一問に挑戦」へ。<br>登録なしでプレイできます。':'Scan to open the announcement and select “Try the championship puzzle”. No sign-up needed.'}</p>
        <a href="${url}">${url}</a></div>
      </footer>
      <aside>${notice}</aside>
    `,lang);
    await page.evaluate(title=>{ document.title=title; },title);
    const pdf=join(directory,'frontier-2027-'+lang+'.pdf');
    await page.pdf({path:pdf,format:'A4',preferCSSPageSize:true,printBackground:true});
    verify(pdf,url);
    await render('challenge-card',`
      <header>${crest}<div><h1>${title}</h1><p>${date}</p></div></header>
      <section><p class="tag">01 &nbsp; / &nbsp; ${label}</p><h2>${question}</h2><p class="lead">${lead}</p></section>
      ${board}<div class="options">${options}</div>
      <footer><div><b>${ja?'この一問を試す':'Play the puzzle'}</b><p>${puzzleUrl}</p></div>${problemQr}</footer>
    `,lang);
    const card = join(directory,'frontier-problem-01-'+lang+'.png');
    await art.screenshot({path:card,animations:'disabled'});
    verify(card,puzzleUrl);

    // Print from the actual release article, independent of the poster template and preview host.
    const reader = await browser.newPage({locale:ja?'ja-JP':'en-US'});
    await reader.goto(new URL(ja?'rules.html':'rules-en.html',site.url).href);
    await reader.locator('article #web').waitFor();
    await reader.evaluate(async origin=>{
      for (const a of document.querySelectorAll('article a[href]')) {
        const u = new URL(a.href);
        if (u.origin !== location.origin) throw Error('Unexpected print link');
        a.href = origin+u.pathname+u.search+u.hash;
      }
      await document.fonts.ready;
    },destination.origin);
    const book = join(directory,'frontier-rules-1.0-'+lang+'.pdf');
    await reader.pdf({path:book,format:'A4',preferCSSPageSize:true,printBackground:true,tagged:true,outline:true});
    await reader.close();
    const pages = python(`
import fitz,sys
doc=fitz.open(sys.argv[1])
article=''.join(p.get_text() for p in doc)
assert "v1.0" in article and ("王の継承" if "ja.pdf" in sys.argv[1] else "Crown succession") in article
assert all(len(p.get_text())>170 for p in doc), "unexpected empty page"
links={l.get('uri') for p in doc for l in p.get_links() if l.get('uri')}
assert ${JSON.stringify(puzzleUrl)} in links
assert all(link.startswith(${JSON.stringify(destination.href)}) for link in links)
print(len(doc))
`,book);
    console.log('Verified printable rules',book,pages,'pages');
  }
  // Include only public assets. Never zip the working directory or internal event plans.
  const kit=python(`
import sys,zipfile
from pathlib import Path
folder=Path(sys.argv[1])
out=folder.parent/'frontier-campaign-2027.zip'
files=['cup-2027.png']+[base+'-'+lang+ext for lang in ('ja','en') for base,ext in (
 ('frontier-tabletop','.pdf'),('frontier-rules-1.0','.pdf'),('frontier-2027','.pdf'),('frontier-problem-01','.png'))]
with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED) as z:
    for n in files:
        z.write(folder/n,n)
with zipfile.ZipFile(out) as z:
    assert z.namelist()==files and z.testzip() is None
    assert all(z.read(n)==(folder/n).read_bytes() for n in files)
print(out)
`,directory);
  console.log('Verified public kit',kit);
}
