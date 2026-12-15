// 端末と同じ重みで、応答15の序盤の白の全候補を固定し、その後を指し切る。
import {registerHooks} from 'node:module';
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {readFileSync,existsSync,mkdirSync,writeFileSync,renameSync} from 'node:fs';
import {setPriority,constants} from 'node:os';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';
setPriority(0,constants.priority.PRIORITY_LOW);
registerHooks({resolve(s,c,next){
  if (/^\.\.?\/[^.]+$/.test(s)) s+='.ts';
  return next(s,c);
}});
const {newGame,MODES,TRIALS,ANSWER15_ID,playTurn,legalMoves}=await import('@three-rules/engine');
const {token,notation}=await import('../../apps/web/src/study/study-move.ts');
const rule=TRIALS[ANSWER15_ID],args=process.argv.slice(2);
const folder=new URL('../data/deflect/',import.meta.url),out=new URL('../reports/frontier-next/deflect.json',import.meta.url);
const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;
const hash=b=>createHash('sha256').update(Buffer.from(b)).digest('hex');
const assets={},nets=[];
const verify=args.includes('--verify'),smoke=args.includes('--smoke');
for(const name of ['a50','b40']){
  const binary=bytes(name==='a50'?'a50.wasm':'player.wasm'),model=bytes(name+'.bin');
  assets[name]=[hash(binary),hash(model)];
  if(!verify)nets.push(await mobilePlayer(binary,model));
}
const opening=[32922,33106,32778,32841,33107];
assert.deepEqual(opening.map(notation),['Rc4','Pc3','Kc2','Qb2','Pd3']);
assert.equal(rule.earlyResponse,1);
assert.equal(rule.chessMinimum,8);
assert.equal(rule.secondFrom,15);
assert.equal(rule.earlyFlip,4);
const pairs=[[64,0],[256,0],[64,1],[256,1]];
const sig=hash(JSON.stringify({rule,assets,opening,pairs}));
mkdirSync(folder,{recursive:true});
function stop(){
  if(existsSync(new URL('../models/stop',import.meta.url)) || Date.now()>=Date.parse(process.env.FRONTIER_UNTIL_UTC||''))process.exit(75);
}
const play=(s,m,t)=>{
  const turn=legalMoves(s).find(x=>token(x)===m);
  assert.ok(turn);
  assert.ok(t===null||MODES[t]);
  return playTurn(s,turn,t===null?undefined:MODES[t]);
};
const all=[];
for(const [j,n] of [1,3,5].entries()){
  const prefix=opening.slice(0,n).map(x=>[x,null]);
  const base=prefix.reduce((s,[m,t])=>play(s,m,t),newGame('reversi',ANSWER15_ID));
  assert.equal(base.turn,'W');
  const alternatives=legalMoves(base).map(token);
  assert.equal(alternatives.length,[18,36,20][j]);
  const cases=[];
  for(const x of alternatives){
    const root=play(base,x,null),start=[...prefix,[x,null]];
    const results=[];
    for(const [id,[level,white]] of pairs.entries()){
      if(args.includes('--a')&&white!==0 || args.includes('--b')&&white!==1)continue;
      stop();
      let s=root;
      const path=new URL(n+'-'+x+'-'+id+'.json',folder);
      if(existsSync(path)){
        const saved=JSON.parse(readFileSync(path,'utf8'));
        assert.equal(saved.sig,sig);
        assert.equal(saved.id,id);
        assert.deepEqual(saved.turns.slice(0,n+1),start);
        s=saved.turns.slice(n+1).reduce((u,[m,t])=>play(u,m,t),s);
        assert.deepEqual(s.result??null,saved.result);
        assert.ok(s.result||s.log.length===400);
      }else{
        assert.ok(!verify,'未完 '+path);
        const turns=start.slice();
        while(!s.result&&s.log.length<400){
          stop();
          const black=s.turn==='B',net=nets[black?0:white];
          net.load(rule,2,turns);
          const {move,to}=net.reply(black?level:64);
          s=play(s,move,to);
          turns.push([move,to]);
        }
        if(!smoke){
          const pending=new URL(path.href+'.pending');
          writeFileSync(pending,JSON.stringify({sig,id,turns,result:s.result??null}));
          renameSync(pending,path);
        }
      }
      results.push({winner:s.result?.winner??(s.result?'D':'?'),reason:s.result?.reason,ply:s.log.length,
        changes:s.log.flatMap((r,i)=>r.change?[i+1]:[])});
      if(smoke){console.log(x,results);process.exit(0);}
    }
    cases.push({x,move:notation(x),results});
    if(!verify)console.log(n+1,notation(x),results.map(r=>r.winner).join(''));
  }
  if(verify){
    assert.ok(cases.every(r=>r.results.length===4));
    const wins=pairs.map((_,i)=>cases.filter(r=>r.results[i].winner==='W').map(r=>r.move));
    const robust=cases.filter(r=>r.results.every(y=>y.winner==='W')).map(r=>r.move);
    all.push({ply:n+1,cases,wins,robust});
    console.log(n+1,wins.map(v=>v.length),robust);
  }
}
if(verify){
  const result=JSON.stringify({sig,assets,rule,opening,pairs,all},null,2)+'\n';
  if(existsSync(out))assert.equal(readFileSync(out,'utf8').replaceAll('\r',''),result);
  else writeFileSync(out,result);
}
