// The physical set uses the exact six glyphs, starting positions and settings from the game.
import { strict as assert } from 'node:assert';
import { readFileSync, copyFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

async function loadArt() {
  const vite=await createServer({
    root:'apps/web', appType:'custom', server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true},
  });
  try {
    const {Glyph}=await vite.ssrLoadModule('/src/components/Disc.tsx');
    const engine=await vite.ssrLoadModule('/@fs/'+resolve('packages/engine/src/index.ts').replaceAll('\\','/'));
    const glyphs = Object.fromEntries([...'KQRBNP'].map(k=>[k,renderToStaticMarkup(createElement(Glyph,{kind:k}))]));
    const {OFFICIAL, RULES_VERSION, KING_AFTER, newGame} = engine;
    assert.deepEqual([RULES_VERSION, KING_AFTER, OFFICIAL.chessMinimum, OFFICIAL.reversiPoints,
      OFFICIAL.secondFrom, OFFICIAL.earlyFlip, OFFICIAL.komi, OFFICIAL.checkReply],['1.0',8,8,6,15,4,2.5,true]);
    return {glyphs, chess:newGame('chess').board, reversi:newGame('reversi').board};
  } finally { await vite.close(); }
}
const list = (count, fn) => Array.from({length:count},(_,i)=>fn(i)).join('');
const base='KQRRBBNN'+'P'.repeat(32);
const supplies=base+'KQRBN'+'!#...';
assert.equal(supplies.length,50);

function paper(art,ja,href,qr) {
  const txt=(jp,en)=>ja?jp:en;
  const marker=(k,w)=>{
    if(k==='!')return '<strong class="chip '+(w?'on':'off')+'">'+(w?'1':'0')+'</strong>';
    if(k==='#')return '<strong class="chip counter">15</strong>';
    if(k==='.')return '<i class="spare"></i>';
    return '<svg class="piece '+(w?'white':'black')+'" viewBox="0 0 100 100" role="img" aria-label="'+(w?'W':'B')+k+'">'
      +'<circle class="face" cx="50" cy="50" r="48"/>'+art.glyphs[k]+'</svg>';
  };
  const diagram=position=>'<div class="grid">'+list(64,i=>{
    const y=i>>3, x=i%8, piece=position?.[8*(7-y)+x];
    return '<div class="'+((x+y)%2?'dark':'light')+'">'+(piece?marker(piece.kind,piece.color==='W'):'')+'</div>';
  })+'</div>';
  const files='<div class="file">'+list(8,i=>'<span>'+'abcdefgh'[i]+'</span>')+'</div>';
  const ranks='<div class="rank">'+list(8,i=>'<span>'+(8-i)+'</span>')+'</div>';
  const header=(n,title)=>'<header><div><small>FD2ZP &nbsp; FRONTIER &nbsp; / &nbsp; v1.0</small><h1>'+title+'</h1></div><b>0'+n+' <em>/ 04</em></b></header>';
  const footer=txt('A4・片面・実際のサイズ　｜　1マスは21mm。囲碁はマスの中央に置きます。','A4 · Single-sided · Actual size. Each square is 21 mm. Play Go at the centers.');
  const board='<section>'+header(1,txt('フロンティア','Frontier'))+
    '<p class="caption">'+footer+'</p><div class="surface">'+files+'<div class="across">'+ranks+diagram()+ranks+'</div>'+files+'</div>'+
    '<h2 class="turn-header">'+txt('2番目のルール　｜　着手のたびに印を進める。パスを含め、両者の手を数える。','Second game · Advance the counter after each move, including passes by either side.')+'</h2>'+
    '<div class="track">'+list(15,i=>'<b>'+(i+1)+'</b>')+'</div>'+
    '<div class="tail"><div><h2>'+txt('チェス → 囲碁 → リバーシ → チェス','Chess → Go → Reversi → Chess')+'</h2><p>'+
    txt('変更は各自一度。着手後に宣言し、次は相手の番。終局が先です。<br>準備は4枚目へ。右のコードでルールブック全文を開けます。',
      'One switch each. Declare it after your move. Your opponent plays next. An ending comes first. See sheet 4 for setup or scan for the full rules.')+
    '</p></div><a href="'+href+'">'+qr+'</a></div></section>';

  function tiles(white) {
    // One fold down the center. Mirror the order of the cells, never the drawing of a knight.
    const print=list(10,y=>{
      const row=supplies.slice(y*5,y*5+5);
      return list(10,x=>{
        const symbol=row[x<5?x:9-x];
        return '<div data-piece="'+symbol+'">'+marker(symbol,x<5)+'</div>';
      });
    });
    return '<section>'+header(white?2:3,white?txt('駒シート　白の手元','White’s pieces'):txt('駒シート　黒の手元','Black’s pieces'))+
      '<p class="caption">'+txt('中央の破線を山折りにし、白黒が外を向くように貼ります。乾いたらマスごとに切り離します。',
        'Fold on the center line with both faces out. Glue the blank sides together. Cut the squares apart when dry.')+
      '</p><div class="pieces">'+print+'</div><div class="guide"><small>18 mm</small><b>'+txt('中央で折る','Center fold')+'</b><small>18 mm</small></div>'+
      '<div class="notes"><p><b>'+txt('上の8段','Rows 1–8')+'</b> '+
      txt('各色 K1、Q1、R2、B2、N2。ポーンはシートごとに32枚。両シートのポーンを合わせて共用します。取られた駒は手元に戻りません。ポーンだけは何枚でも使えます。','Each color has 1 K, 1 Q, 2 R, 2 B and 2 N. Pool all 64 pawn discs from both sheets. Captures never refill your supply. Pawns are unlimited.')+
      '</p><p><b>'+txt('下の2段','Rows 9–10')+'</b> '+
      txt('9段目は継承・昇格用の予備。手元に加えません。空欄3枚にも必要な駒種を書けます。1の印は変更したら0に返します。15の印はどちらか1枚を丸く切って、共通の手数表に使います。','Row 9 holds spares for succession and promotion only. Label blank discs if needed. Flip 1 to 0 when you switch. Cut one of the two 15 counters into a circle for the move track.')+
      '</p><p><b>'+txt('予備駒を使うとき','Using spare pieces')+'</b> '+
      txt('継承は位置と色を変えずに駒を交換します。継がなかった元の王はポーンになります。昇格は手元と別に Q・R・B・N から選べます。', 'At succession, swap the disc on the same square, keeping its color. Unchosen kings become pawns. A pawn promotion can use Q, R, B or N regardless of your supply.')+
      '</p></div></section>';
  }

  const heading=(n,title)=>'<h2><b>'+n+'</b>'+title+'</h2>';
  const block=(name,text)=>'<p><strong>'+name+'　</strong>'+text+'</p>';
  const quick='<section class="guide-page">'+header(4,txt('最初の一局','Your first match'))+
    heading('1',txt('コインで先手を決め、先手が種目を選ぶ','Toss a coin. The first player chooses the opening.'))+
    '<div class="setups">'+diagram(art.chess)+'<div>'+
    block(txt('左・チェス','Left · Chess'),txt('白から。駒を並べると、残る手駒はポーンだけです。','White starts. Only pawns remain in reserve.'))+
    block(txt('囲碁','Go'),txt('黒から。盤は空にします。','Black starts on an empty board.'))+
    block(txt('右・リバーシ','Right · Reversi'),txt('黒から。中央はすべてポーン。','Black starts. All four discs are pawns.'))+'</div>'+diagram(art.reversi)+'</div>'+
    '<p>'+txt('白の手元が1段目、黒は8段目。色は最後まで同じです。1の印を1枚ずつ持ちます。駒は返っても種類は変わらず、今の色で数えます。囲碁とリバーシでは、置く駒を手元から選びます。自分のキングを一度も置いておらず、盤上に自分のポーンが8枚以上なら、次に置ける駒はキングだけです。',
    'White sits by rank 1, Black by rank 8. Keep your colors. Take one “1” token each. Flips change the color but keep the piece type. In Go and Reversi choose any available piece to place. If you have never placed your king and have at least eight pawns on the board, you can only place the king.')+'</p>'+
    heading('2',txt('この一手で変えるなら、着手と一緒に宣言','Call your switch as you make your move'))+
    '<p>'+txt('着手と反転・捕獲などを済ませ、終局していなければ変更します。使う順番は自由で、使わずに終えても構いません。最初の種目では初手から、2番目では原則15手目を指した直後から使えます。同じ種目には戻れません。','Complete your move and any captures or flips. If play has not ended, apply the switch and give your opponent the next move. Either player may switch first. You may keep your switch. Switch from move 1 in the first game or normally from move 15 in the second. Never repeat a game.')+'</p>'+
    block(txt('15手目を待たない場合','Early switch'),txt('2番目で駒・石を取られた、4枚以上返された、または相手のチェスの手で王手されたら、直後の合法手で変更できます。王手は必ず解いてから。移行時からの王手は対象外です。','In game two, you can switch after your immediate legal reply to a capture, a flip of at least four discs, or a check given by a chess move. You must escape check first. A check on entry does not count.'))+
    heading('3',txt('盤面を引き継ぐ','Keep the position'))+
    block(txt('チェス → 囲碁','Chess → Go'),txt('呼吸点のない連を白黒同時に取り除きます。','Simultaneously remove every group of either color with no liberties.'))+
    block(txt('囲碁 → リバーシ','Go → Reversi'),txt('両者とも6か所以上置けるときだけ。今ある石はそのままです。','Both players must have at least six placement squares each. Keep all discs.'))+
    block(txt('リバーシ → チェス','Reversi → Chess'),txt('両者とも8枚以上が必要。まず今の王を優先し、次にほかの駒を調べます。各組の中で自陣奥から段ごとに e d f c g b h a の順。変更する側の候補を一つ固定して相手を順に試し、だめなら次の自分の候補へ。残りの王をポーンにした結果、両王が隣り合わず、自分の王が安全で終局しない最初の組に決めます。組がなければ変更できません。','Each color needs at least eight discs. Try its current kings first, then other pieces. In each group, start from the home rank and try e d f c g b h a across each row. For each of your candidates try all opposing candidates. Any unchosen king becomes a pawn. Use the first pair with nonadjacent kings, your king safe and play able to continue. No pair means no switch.'))+
    block(txt('途中からのチェス','Entering chess'),txt('両者ともキングは配置済みとして、未使用のキングは手元から外します。キャスリング、ポーンの2マス前進、アンパッサンはできません。すでに最終段にいるポーンはそのままです。','Both kings now count as placed. Set aside any unused kings. No castling, double pawn moves or en passant. Pawns already on their last rank stay pawns.'))+
    heading('4',txt('終わった種目で勝負を決める','The last game decides the result'))+
    '<p>'+txt('チェスは詰み。囲碁は連続2パスで全石を生きとし、石数と囲んだ空点の合計に白2目半。リバーシは両者とも置けなくなったら石数で決めます。引き分けもそのまま引き分け。反復・昇格など細かい決まりは全文で確認できます。','Checkmate wins in chess. After two passes in Go, count all stones as alive, add surrounded empty points and give White 2.5 points. Reversi ends when neither can play. Most discs wins. A draw stands. See the full rules for repetition and promotion.')+
    '</p><a class="url" href="'+href+'">'+href+'</a></section>';
  return board+tiles(true)+tiles(false)+quick;
}

export async function tabletop(browser,directory,destination,qr,python) {
  const art=await loadArt();
  const style=readFileSync(new URL('./tabletop.css',import.meta.url),'utf8');
  const page=await browser.newPage();
  await page.emulateMedia({media:'print'});
  try {
    for (const lang of ['ja','en']) {
      const ja=lang==='ja';
      const href=new URL(ja?'rules.html':'rules-en.html',destination).href;
      const html=paper(art,ja,href,qr(href));
      const title=ja?'FD2ZPフロンティア v1.0　印刷用セット':'FD2ZP Frontier v1.0 · Print & Play';
      await page.setContent('<!doctype html><html lang="'+lang+'"><meta charset="UTF-8"><title>'+title+'</title><style>'+style+'</style><body>'+html+'</body></html>');
      await page.evaluate(()=>document.fonts.ready);
      const check=await page.evaluate(()=>{
        const sheets=[...document.querySelectorAll('section')];
        const spaces=sheets.map(s=>Math.floor((s.getBoundingClientRect().bottom-s.lastElementChild.getBoundingClientRect().bottom)*25.4/96));
        const diagrams=[...document.querySelectorAll('.grid')].map(g=>g.querySelectorAll('.piece').length);
        const tiles=[...document.querySelectorAll('.pieces')].map(t=>{
          const faces=[...t.children];
          const middle=t.getBoundingClientRect().left+t.getBoundingClientRect().width/2;
          const square=faces[0].getBoundingClientRect();
          if(Math.abs(square.width*25.4/96-18)>.1)throw Error('Invalid tile width');
          for(let y=0;y<10;y++)for(let x=0;x<5;x++){
            const a=faces[y*10+x],b=faces[y*10+9-x];
            if (a.dataset.piece!==b.dataset.piece || Math.abs(a.getBoundingClientRect().left+b.getBoundingClientRect().right-2*middle)>1)
              throw Error('The faces do not fold together');
          }
          return faces.length;
        });
        return {spaces,diagrams,tiles};
      });
      console.log('Print & Play',lang,check);
      assert.deepEqual(check.diagrams,[0,32,4]);
      assert.deepEqual(check.tiles,[100,100]);
      assert.ok(check.spaces.every(mm=>mm>=10),JSON.stringify(check.spaces));
      const name='frontier-tabletop-'+lang+'.pdf';
      const file=join(directory,name);
      await page.pdf({path:file,format:'A4',preferCSSPageSize:true,printBackground:true,tagged:true,outline:true});
      const code=python(`
import fitz,sys,cv2,numpy as np
cv2.setNumThreads(1)
doc=fitz.open(sys.argv[1])
assert len(doc)==4
assert all(abs(p.rect.width-595)<2 and abs(p.rect.height-842)<2 for p in doc)
assert all(any(link.get('uri')==${JSON.stringify(href)} for link in doc[i].get_links()) for i in [0,3])
page=doc[0].get_pixmap(dpi=180,colorspace=fitz.csGRAY)
img=np.frombuffer(page.samples,np.uint8).reshape(page.height,page.width)
print(cv2.QRCodeDetector().detectAndDecode(img[round(.78*page.height):,round(.70*page.width):])[0])
`,file);
      assert.equal(code,href);
      // Avoid changing the checked-in file if only Chromium's PDF creation timestamp changed.
      const target=join('apps/web/public',name);
      const content=path=>readFileSync(path,'latin1').replace(/\/(Creation|Mod)Date \(D:[^)]*\)/g,'');
      if (existsSync(target) && content(file)===content(target)) copyFileSync(target,file);
      else copyFileSync(file,target);
      console.log('Verified fold, size, setup and QR',name,code);
    }
  } finally { await page.close(); }
}
