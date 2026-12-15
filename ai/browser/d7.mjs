// 24手目がPf6とKf6の2種について、25〜28手目の変更付き3手詰みを全て照合する。
import { strict as assert } from 'node:assert';
import { readFileSync,writeFileSync,existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { setPriority,constants } from 'node:os';
setPriority(0,constants.priority.PRIORITY_LOW);
const hooks=registerHooks({resolve(s,c,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const { MODES,BETA1_ID,newGame,playTurn,legalMoves,squareName }=await import('@three-rules/engine');
const { token,notation,preview }=await import('../../apps/web/src/study/study-move.ts');
hooks.deregister();
const dir=new URL('../reports/frontier-next/',import.meta.url);
const source=readFileSync(new URL('d7.json',dir),'utf8').replaceAll('\r\n','\n');
const study=JSON.parse(source);
const {line}=study.game.entry;
const positions=[newGame('reversi',BETA1_ID)];
const code=s=>{
  const l=s.log.at(-1);
  return [token(l.move),l.change?MODES.indexOf(l.change.to):null];
};
function actions(s){
  if(s.result)return [];
  return legalMoves(s).flatMap(m=>{
    const {stay,fire}=preview(s,m);
    return fire?[stay,fire]:[stay];
  });
}
function step(s,[u,v]){
  const move=legalMoves(s).find(a=>token(a)===u);
  assert.ok(move);
  const after=playTurn(s,move,v==null?undefined:MODES[v]);
  assert.deepEqual(code(after),[u,v]);
  return after;
}
for(const a of line) positions.push(step(positions.at(-1),a));
assert.equal(positions[28].result.reason,'checkmate');
assert.equal(positions[28].result.winner,'W');
const original=positions[23];
const passK=step(original,[0x8000+45,null]);
const wide={};
const checks={};
let inspected=0;
function three(s) {
  const all=actions(s);
  if(s.mode!=='reversi'||s.result)return {legal:0,ways:[]};
  const ways=[];
  for(const v of all.filter(a=>a.mode==='chess')){
    const crown=v.log.at(-1).change.crown.kings;
    const replies=actions(v);
    const tests=[];
    for(const b of replies) {
      // 合法な黒の変化ごとに、白のチェスでの詰みを探す。反証が一つあれば不成立。
      const mates=[];
      if(!b.result&&b.mode==='chess'){
        for(const m of legalMoves(b)){
          inspected++;
          const t=playTurn(b,m);
          if(t.result?.reason==='checkmate'&&t.result.winner==='W') mates.push(token(m));
        }
      }
      tests.push({reply:code(b),mates});
      if(!mates.length)break;
    }
    const forced=!!tests.length&&tests.every(x=>x.mates.length);
    ways.push({move:code(v),kings:[crown.W,crown.B],responses:replies.length,tests,forced});
  }
  return {legal:all.length,ways};
}
for(const [key,s] of [['P',positions[24]],['K',passK]]){
  const replies=actions(s);
  wide[key]=replies.map(next=>({choice:code(next),...three(next)}));
  assert.equal(replies.length,10);
  for(const v of wide[key]){
    assert.equal(v.choice[1],null);
    if(key==='K')assert.ok(!v.ways.some(w=>w.forced));
  }
}
const won=v=>v.ways.filter(w=>w.forced).map(w=>notation(w.move[0]));
assert.deepEqual(wide.P.filter(x=>won(x).length).map(x=>notation(x.choice[0])).sort(),['Bc4','Bd2','Pc4','Pd2']);
const exact=wide.P.find(x=>x.choice[0]===line[24][0]);
assert.deepEqual(won(exact),['Kd7']);
const proof=exact.ways.find(z=>z.forced);
assert.deepEqual(proof.kings.map(squareName),['d7','f7']);
assert.equal(proof.responses,1);
assert.deepEqual(proof.tests,[{reply:line[26],mates:[line[27][0]]}]);
assert.deepEqual(exact.ways.find(z=>notation(z.move[0])==='Pd7').kings.map(squareName),['d1','f3']);
for(const [key,q] of Object.entries(study.cases)){
  const before=key==='25k'?passK:key==='26k'?step(passK,line[24]):positions[q.ply-1];
  checks[key]=Object.fromEntries(Object.entries(q.choices).map(([name,a])=>{
    const out=step(before,a);
    const r={move:notation(a[0]),change:a[1]==null?null:MODES[a[1]]};
    if(q.ply===25) r.allForced=won(wide[key==='25'?'P':'K'].find(m=>m.choice[0]===a[0]));
    if(key==='26') r.hit=code(out)[1]===0&&won(exact).includes(r.move);
    return [name,r];
  }));
}
const output={source:createHash('sha256').update(source).digest('hex'),inspected,wide,checks,
  notation:line.map(([m,r])=>notation(m)+(r==null?'':' → '+MODES[r]))};
console.log('verified',inspected,exact.legal,exact.ways.length,proof);
console.log(checks['25']);
console.log(checks['26']);
const file=new URL('d7-checked.json',dir);
if(existsSync(file)) assert.deepEqual(output,JSON.parse(readFileSync(file,'utf8')));
else if(process.argv.includes('--save'))writeFileSync(file,JSON.stringify(output,null,2)+'\n',{flag:'wx'});
