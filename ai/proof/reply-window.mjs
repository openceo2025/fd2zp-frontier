// β1で最初に変更した手を別条件で再生。入力は初回宣言までの合法な棋譜だけ。
import { setPriority, constants } from 'node:os';
import { createInterface } from 'node:readline';
import { registerHooks } from 'node:module';
import { strict as assert } from 'node:assert';

setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const { newGame, legalMoves, applyMove, changeOption, declareChange, nextMode, REPLY_STUDY }=
  await import('@three-rules/engine');
const { perform }=await import('../../apps/web/src/study/read.ts');
const { token }=await import('../../apps/web/src/study/study-move.ts');
const modes=['chess','go','reversi'];
const [r,j,a,u]=REPLY_STUDY;

function losesNow(s){
  assert.equal(s.modes.length,3);
  assert.ok(!s.result);
  // 連続パス数は0。以後変更のない囲碁で1手では終局しない。
  if(s.mode==='go')return false;
  const seen=new Set();
  for(const m of legalMoves(s)){
    if(m.type==='place'){
      if(seen.has(m.at))continue;
      seen.add(m.at);
    }
    if(applyMove(s,m).result?.winner===s.turn) return true;
  }
  return false;
}

function test(start,line,next){
  const pre=line.slice(0,-1).reduce(perform,newGame(modes[start],u));
  assert.equal(pre.stage,'change');
  assert.equal(line.at(-1),0xc002+(start+1)%3);
  const s=perform(pre,line.at(-1));
  const choices=legalMoves(s);
  let possible=0, safe=0, victory=0, played=0;
  const sites=new Set(), guards=new Set();
  const result=new Map();
  for(const m of choices){
    const id=m.type==='move'?token(m)&4095:m.type==='place'?m.at+4096:8192;
    // 囲碁→リバーシ以降にチェスへ入れない場合は、石の種類が違っても同じ結論。
    const key=s.mode==='go'?id:token(m);
    let outcome=result.get(key);
    if(outcome===undefined){
      const t=applyMove(s,m);
      outcome=t.result?.winner===s.turn?3:t.stage!=='change'?0:
        losesNow(declareChange(t,nextMode(t)))?1:2;
      result.set(key,outcome);
    }
    if(outcome===3)victory++;
    if(outcome===1||outcome===2){
      possible++;
      sites.add(id);
      if(outcome===2){
        safe++;
        guards.add(id);
      }
    }
    if(token(m)===next)played=outcome+1;
  }
  assert.ok(played);
  for(const edition of [r,j,a]){
    const option=changeOption({...pre,edition});
    assert.equal(option.available,edition===a || start===1 ? possible>0 : true);
  }
  return [choices.length,possible,sites.size,safe,guards.size,victory,played-1];
}

for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const [id,start,prefix,next]=JSON.parse(line);
  process.stdout.write(JSON.stringify([id,...test(start,prefix,next)])+'\n');
}
