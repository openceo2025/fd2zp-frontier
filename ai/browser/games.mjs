// 配布するAIの全着手を画面の独立したルールエンジンで判定し、毎手棋譜から復元する。
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
const hook=registerHooks({resolve(s,c,next){if(s.startsWith('./')&&!s.endsWith('.ts'))s+='.ts';return next(s,c)}});
const { newGame,playTurn,legalMoves,OFFICIAL,BETA1,MODES }=await import('../../packages/engine/src/index.ts');
hook.deregister();
const data = name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const large=process.argv.includes('--large');
const rule=process.argv.includes('--beta1') ? BETA1 : OFFICIAL;
const model=large?'a50':'b40';
const moduleName=rule.checkReply?'check-'+model:large?'a50':'player';
const ai=await mobilePlayer(data(moduleName+'.wasm'),data(model+'.bin'));
function code(m) {
  if (m.type==='pass') return 0xc000;
  const kind=x=>'KQRBNP'.indexOf(x);
  if (m.type==='place') return 0x8000|(kind(m.kind)<<6)|m.at;
  return m.from|(m.to<<6)|(m.promotion?kind(m.promotion)<<12:0);
}
const counts=[0,0,0];
const depths=process.argv.slice(2).filter(k=>k!=='--large' && k!=='--beta1').map(Number);
for (const n of (depths.length?depths:[8,64,256])) {
  for(const [i,mode] of MODES.entries()) {
    let game=newGame(mode,rule.id);
    const turns=[];
    while(!game.result) {
      ai.load(rule,i,turns);
      const {move,to}=ai.reply(n);
      const action=legalMoves(game).find(m=>code(m)===move);
      assert.ok(action);
      game=playTurn(game,action,to==null?undefined:MODES[to]);
      turns.push([move,to]);
      assert.ok(turns.length<=400);
    }
    counts[i]+=turns.length;
    console.log([rule.id,n,mode,turns.length,game.modes.join('/'),game.result.reason,game.result.winner].join(' '));
  }
}
console.log('verified plies',counts);
