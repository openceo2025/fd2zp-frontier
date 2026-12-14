// 3手詰めがあった最初の図を全件検算する。Webエンジンと配布版AIで独立に再生。
import { strict as assert } from 'node:assert';
import { registerHooks } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setPriority, constants } from 'node:os';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';

registerHooks({ resolve(id, context, next) {
  if (id.startsWith('./') && !id.endsWith('.ts')) id += '.ts';
  return next(id,context);
} });
setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
const { applyMove, declareChange, declineChange, legalMoves, newGame, TRIALS } =
  await import('../../packages/engine/src/index.ts');
const KEEP=0xc001, TO=KEEP+1;
const modes=['chess','go','reversi'];
const token = m => m.type==='pass' ? 0xc000 : m.type==='place'
  ? 0x8000|('KQRBNP'.indexOf(m.kind)<<6)|m.at
  : m.from | m.to<<6 | (m.promotion ? 'KQRBNP'.indexOf(m.promotion)<<12 : 0);
const get = (s,m) => {
  const move = legalMoves(s).find(v=>token(v)===m);
  assert.ok(move,'手が合法でない');
  return move;
};
const bytes = name => Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const large=process.argv.includes('--large');
const wasm=bytes(large?'a50.wasm':'player.wasm'), weights=bytes(large?'a50.bin':'b40.bin');
const hash = v => createHash('sha256').update(Buffer.from(v)).digest('hex');
const json = url => JSON.parse(readFileSync(url, 'utf8'));
const save=process.argv.includes('--save'), quick=process.argv.includes('--trees');
const smoke=process.argv.includes('--smoke');
const [tag='pure',key='wave',edition='frontier-b1']=process.argv.slice(2).filter(k=>!k.startsWith('--'));
assert.ok([tag,key,edition].every(k=>/^[a-z0-9-]+$/i.test(k)));
const study=json(new URL('../reports/frontier-next/sight-'+tag+'.json',import.meta.url))[key];
const base=new URL('../reports/frontier-next/puzzles-'+edition+'.json',import.meta.url);
const url=large ? new URL('../reports/frontier-next/a50-'+edition+'.json',import.meta.url) : base;
const trial=TRIALS[edition];
const rule=study.rule;
assert.equal(rule.order,1);
assert.equal(rule.changes,2);
assert.equal(rule.again,0);
assert.equal(rule.limit2,0);
assert.deepEqual(trial,{id:edition,firstFrom:rule.hold1,secondFrom:rule.hold2,chessMinimum:rule.crown,
  bothSafe:!!rule.nocheck,natural:!!rule.heirs,earlyFlip:rule.spark??0,earlyResponse:rule.response??0,
  reversiPoints:rule.safe-1,komi:rule.komi});
const previous=existsSync(url)?json(url):null;
const source=(large?json(base):previous)??(()=>{
  const data=readFileSync(new URL('../data/sight/'+tag+'/'+key+'.json',import.meta.url));
  assert.equal(hash(data),study.trees);
  return JSON.parse(data.toString('utf8'));
})();
assert.equal(source.cases.length,study.total.games_with_mate);
assert.equal(new Set(source.cases.map(v=>v.history)).size,study.total.unique);
const depths=[8,64,256];
const player=quick?null:await mobilePlayer(wasm,weights);
const report={tag,key,edition,depths,trees:study.trees,wasm:hash(wasm),model:hash(weights),cases:[]};
function replay(row) {
  let s=newGame('go',edition);
  const turns=[];
  for (const m of row.prefix) {
    if (m===KEEP) s=declineChange(s);
    else if (m>=TO) {
      turns.at(-1)[1]=m-TO;
      s=declareChange(s,modes[m-TO]);
    } else {
      turns.push([m,null]);
      s=applyMove(s,get(s,m));
    }
  }
  assert.equal(s.log.length+1,row.ply);
  assert.equal(s.turn,row.side?'B':'W');
  assert.equal(s.stage,'move');
  assert.equal(s.mode,'reversi');
  assert.equal(hash(Uint16Array.from(row.prefix).buffer),row.history);
  return { s,turns };
}

function confirm(s) {
  const result={};
  for(const move of legalMoves(s)) {
    if(move.type==='pass') continue;
    const a=applyMove(s,move);
    if(a.stage!=='change') continue;
    const chess=declareChange(a,'chess');
    assert.equal(chess.stage,'move');
    const replies=legalMoves(chess);
    assert.ok(replies.length);
    const mates={};
    let forced=true;
    for(const reply of replies) {
      const u=applyMove(chess,reply);
      if(u.result) { forced=false; break; }
      const win=[];
      for(const end of legalMoves(u)) {
        const r=applyMove(u,end).result;
        if(r?.reason==='checkmate' && r.winner===s.turn) win.push(token(end));
      }
      if(!win.length) { forced=false; break; }
      mates[token(reply)]=win.sort((a,b)=>a-b);
    }
    if(forced) result[token(move)]=mates;
  }
  return result;
}

function solve(s,turns,sims,answers) {
  const play=path=>{ player.load(trial,1,path); return player.reply(sims); };
  // 応手も詰みの情報も配布AIには渡さず、実戦と同じ関数を呼ぶ。
  const {move,to}=play(turns);
  const after=applyMove(s,get(s,move));
  if(to!=null) declareChange(after,modes[to]);
  const same=Object.keys(answers).some(m=>(+m&63)===(move&63));
  const choice=answers[move]?(to===0?'found':'held'):same?'kind':'square';
  const rec={move,to,choice};
  if(choice!=='found') return rec;
  const chess=declareChange(after,'chess');
  rec.replies={};
  let all=true;
  for (const [r,wins] of Object.entries(answers[move])) {
    const u=applyMove(chess,get(chess,+r));
    const next=play([...turns,[move,0],[+r,null]]);
    assert.equal(next.to,null);
    const v=applyMove(u,get(u,next.move));
    const won=v.result?.winner===s.turn && v.result.reason==='checkmate';
    assert.equal(won,wins.includes(next.move));
    rec.replies[r]=next.move;
    all&&=won;
  }
  rec.complete=all;
  return rec;
}
for (const [index,row] of source.cases.entries()) {
  const {s,turns}=replay(row);
  const answers=confirm(s);
  const saved=JSON.parse(JSON.stringify(row.answers));
  for (const m of Object.values(saved)) for(const ends of Object.values(m)) ends.sort((a,b)=>a-b);
  assert.deepEqual(answers,saved);
  assert.ok(Object.keys(answers).length);
  const {file,uid,prefix,history,side,ply,recorded,changed,choice,result,model}=row;
  const attempts=quick?null:depths.map(n=>solve(s,turns,n,answers));
  report.cases.push(large ? {history,attempts} :
    {file,uid,prefix,history,side,ply,recorded,changed,choice,result,model,answers,attempts});
  if ((index+1)%10===0) console.log(index+1,'trees');
  if (smoke && index>=1) break;
}
if (!quick) {
  report.scores=depths.map((sims,i)=>{
    const runs=report.cases.map(v=>v.attempts[i]);
    return {sims,found:runs.filter(v=>v.choice==='found').length,all:runs.filter(v=>v.complete).length,
      held:runs.filter(v=>v.choice==='held').length,kind:runs.filter(v=>v.choice==='kind').length,
      square:runs.filter(v=>v.choice==='square').length};
  });
  report.never=report.cases.filter(v=>v.attempts.every(a=>a.choice!=='found')).length;
  report.always=report.cases.filter(v=>v.attempts.every(a=>a.complete)).length;
  if(large) {
    assert.equal(source.trees,report.trees);
    assert.deepEqual(source.depths,report.depths);
    report.paired=depths.map((sims,i)=>{
      const match=(old,fresh)=>report.cases.filter((v,j)=>
        !!source.cases[j].attempts[i].complete===old && !!v.attempts[i].complete===fresh).length;
      return {sims,both:match(true,true),neither:match(false,false),onlyA:match(false,true),onlyB:match(true,false)};
    });
    console.log(report.paired);
  }
  console.log(JSON.stringify(report.scores),{never:report.never,always:report.always});
  if (!smoke && previous) assert.deepEqual(report,previous);
  if (!smoke && save && !previous) writeFileSync(url,JSON.stringify(report)+'\n',{flag:'wx'});
}
console.log('OK',report.cases.length,'verified');
