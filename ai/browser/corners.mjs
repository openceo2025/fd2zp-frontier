// 両隅の王。ai/ で node browser/corners.mjs を実行。対戦用のβ1と違い王の二択を使用。
import {registerHooks} from 'node:module';
import {strict as assert} from 'node:assert';
registerHooks({resolve(s,c,next){if(/^\.\.?\/[^.]+$/.test(s))s+='.ts';return next(s,c);}});
const E=await import('@three-rules/engine');
const {parseSquare:p,legalMoves,playTurn,newGame,GUARD_STUDY_ID}=E;
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const bottom=['Kh1 Qc3 Pe2 Pg2 Pa3 Pe3'.split(' '),'Ka1 Qf3 Pf1 Pa2 Pb2 Pd2 Pf2 Pg3'.split(' ')];
export function setup(extra=[['Pa5','Pb5'],[]],version=GUARD_STUDY_ID) {
 let sides=bottom.map((a,i)=>a.concat(extra[i]));
 let s=newGame('go',version);
 if(sides[0].length!==sides[1].length)throw Error('sides');
 for(let j=0;j<sides[0].length*2;j++){
  const x=sides[j%2][j>>1];
  s=playTurn(s,{type:'place',at:p(x.slice(1)),kind:x[0]},j+1===2*sides[0].length?'reversi':undefined);
 }
 for(const x of ['g1','e1'])s=playTurn(s,{type:'place',at:p(x),kind:'P'});
 return s;
}
const toC=(s,k)=>playTurn(s,{type:'place',at:p('c2'),kind:k},'chess');
const play=(s,from,to)=>playTurn(s,{type:'move',from:p(from),to:p(to)});
const legal=s=>legalMoves(s).map(m=>notation(token(m)));
for(const kind of 'RBNP'){
  const r=setup();
  assert.equal(r.removed.length,0);
  let s=toC(r,kind);
  assert.equal(s.mode,'chess');
  assert.equal(s.turn,'W');
  const replies=legal(s);
  if(kind==='N'){
    assert.deepEqual(replies,['a1–b1']);
    s=play(s,'a1','b1');
    s=play(s,'c3','b2');
  }else{
    s=play(s,'f3','g2');
  }
  assert.deepEqual(s.result,{winner:kind==='N'?'B':'W',reason:'checkmate',mode:'chess'});
  console.log(kind+'c2',replies.length,s.result.winner,s.log.length);
}
