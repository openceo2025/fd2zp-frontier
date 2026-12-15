// 同じ囲碁からβ1と3枚3手の試験条件で再生。盤を直接渡さない。
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
const hooks=registerHooks({resolve(id,c,next){
  if(id.startsWith('./')&&!id.endsWith('.ts')) id+='.ts';
  return next(id,c);
}});
const {newGame,applyMove,declineChange,declareChange,legalMoves,succession,STUDY3_ID,BETA1_ID,squareName}=
  await import('../../packages/engine/src/index.ts');
hooks.deregister();
const doc=JSON.parse(readFileSync(new URL('../reports/frontier-next/fortress.json',import.meta.url),'utf8')).proof;
const order=(a,b)=>a-b;
const pass=0xc000;
const move=t=>({type:'place',at:t&63,kind:'KQRBNP'[t>>6&7]});
const code=m=>0x8000|('KQRBNP'.indexOf(m.kind)<<6)|m.at;
const where=(s,c)=>s.board.flatMap((p,i)=>p?.color===c?[i]:[]);
const pawn=(s,at)=>applyMove(s,{type:'place',at,kind:'P'});

function trace(edition){
  let s=newGame('go',edition);
  for(const t of doc.path){
    if(t===pass+1)s=declineChange(s);
    else if(t===pass+4)s=declareChange(s,'reversi');
    else{
      assert.ok(t>=0x8000&&t<pass);
      s=applyMove(s,move(t));
    }
  }
  assert.equal(s.log.length,26);
  assert.equal(s.mode,'reversi');
  assert.equal(s.turn,'B');
  assert.deepEqual(s.log.at(-1).captured.slice().sort(order),doc.removed);
  assert.deepEqual(where(s,'B'),doc.black);
  assert.deepEqual(where(s,'W'),doc.white);
  assert.equal(s.stage,'move');
  return s;
}

for(const edition of [STUDY3_ID,BETA1_ID]){
  const s=trace(edition);
  const choices=legalMoves(s);
  assert.equal(choices.length,25);
  const sites=[...new Set(choices.map(m=>m.at))].sort(order);
  assert.deepEqual(sites,Object.keys(doc.defense).map(Number));
  const now=new Map([1,2,3,4,5,13].map(k=>[k,[]]));
  let turns={},last=new Set();
  for(const m of choices){
    const t=applyMove(s,m);
    assert.equal(t.stage,'move');
    assert.equal(t.turn,'W');
    for(const [k,hits] of now){
      if(succession(t.board,'B',k,false)) hits.push(code(m));
    }
    const [a,b]=doc.defense[m.at];
    let u=pawn(t,a);
    if(b>=0){
      assert.equal(u.turn,'B');
      assert.deepEqual(legalMoves(u),[{type:'pass'}]);
      const p=applyMove(u,{type:'pass'});
      assert.equal(p.stage,'move');
      assert.equal(p.turn,'W');
      assert.equal(succession(p.board,'B',1,false),null);
      assert.deepEqual(where(p,'B'),[38]);
      assert.equal(p.board[31].color,'W');
      assert.equal(p.board[31].kind,'P');
      last.add(squareName(where(p,'B')[0]));
      u=pawn(p,b);
    }
    assert.equal(u.mode,'reversi');
    assert.equal(u.result.winner,'W');
    assert.equal(where(u,'B').length,0);
    const n=u.log.length-s.log.length;
    turns[n]=(turns[n]??0)+1;
  }
  for(const [k,hits] of now)assert.deepEqual(hits.sort(order),doc.tests['k'+k+'h0'].first.slice().sort(order));
  console.log(edition,sites.map(squareName),turns,[...last],Object.fromEntries([...now].map(([k,v])=>[k,v.length])));
}
