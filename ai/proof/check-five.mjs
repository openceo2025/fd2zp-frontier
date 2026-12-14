// C++の発見局面だけを受け取り、Webの合法手から連続王手での全解を作り直す。
// 3手詰めは王手の条件も解いて否定。上の探索より多い応手があっても切り捨てない。
import {registerHooks} from 'node:module';
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setPriority,constants} from 'node:os';
import {strict as assert} from 'node:assert';
import {mobilePlayer} from '../../apps/web/src/game/portable-runtime.ts';
registerHooks({resolve(id,ctx,next){
  if(id.startsWith('./')&&!id.endsWith('.ts')) id+='.ts';
  return next(id,ctx);
}});
setPriority(0,constants.priority.PRIORITY_LOW);
const {applyMove,declareChange,declineChange,legalMoves,newGame,inCheck,TRIALS}=
  await import('../../packages/engine/src/index.ts');
const hash=b=>createHash('sha256').update(Buffer.from(b)).digest('hex');
const keys='KQRBNP';
const token=m=>m.type==='pass'?0xc000:m.type==='place'
  ?0x8000|keys.indexOf(m.kind)<<6|m.at:m.from|m.to<<6|(m.promotion?keys.indexOf(m.promotion)<<12:0);
const get=(s,k)=>{
  const m=legalMoves(s).find(m=>token(m)===k);
  assert.ok(m);
  return m;
};
const file=s=>new URL('../reports/frontier-next/'+s+'.json',import.meta.url);
const read=url=>JSON.parse(readFileSync(url,'utf8'));
const normal=process.argv.includes('--classic');
const edition=normal?undefined:'frontier-b1', name=normal?'v13':'wave';
const source=read(file('five-pure-'+name));
assert.equal(source.games,1800);
const depth=[8,64,256];
const tools=process.argv.includes('--models')&&!normal;
const save=process.argv.includes('--save');
const output=file('proof-five-'+(edition||'v13')+(tools?'-ai':''));
const root=new URL('../data/five/'+name+'/',import.meta.url);
const stop=new URL('../models/stop',import.meta.url);
const until=Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
const result={source:'pure',variant:name,edition:edition??'v13',positions:[]};
const ai=new Map();
if(tools) {
  result.assets={};
  result.depth=depth;
  mkdirSync(root,{recursive:true});
  const bytes=f=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+f,import.meta.url))).buffer;
  for(const [id,w,b] of [['B40','player.wasm','b40.bin'],['A50','a50.wasm','a50.bin']]){
    const wasm=bytes(w),weights=bytes(b);
    result.assets[id]=[hash(wasm),hash(weights)];
    ai.set(id,await mobilePlayer(wasm,weights));
  }
}
const replay=q=>{
  let s=newGame('go',edition);
  const path=[];
  for(const t of q.prefix){
    if(t===0xc001)s=declineChange(s);
    else if(t===0xc004){
      s=declareChange(s,'reversi');
      path.at(-1)[1]=2;
    }else{
      s=applyMove(s,get(s,t));
      path.push([t,null]);
    }
  }
  assert.equal(s.mode,'reversi');
  assert.equal(s.stage,'move');
  assert.equal(s.turn,q.side?'B':'W');
  assert.equal(s.log.length+1,q.ply);
  assert.equal(hash(Uint16Array.from(q.prefix).buffer),q.history);
  return {s,path};
};
const mate=(s,by)=>s.result?.winner===by&&s.result.reason==='checkmate';
function finishes(s){
  if(s.result)return [];
  const wins=[];
  for(const m of legalMoves(s)) if(mate(applyMove(s,m),s.turn))wins.push(token(m));
  return wins;
}
function answers(s) {
  const lines={};
  for(const m of legalMoves(s)){
    if(m.type==='pass')continue;
    const t=applyMove(s,m);
    if(t.stage!=='change')continue;
    const chess=declareChange(t,'chess');
    assert.equal(chess.stage,'move');
    const rs=legalMoves(chess);
    assert.ok(rs.length);
    // この着手から3手以内で詰むなら、出題の前提自体を棄却。
    assert.ok(rs.some(r=>!finishes(applyMove(chess,r)).length));
    if(!inCheck(chess,chess.turn)) continue;
    const line={};
    let good=true;
    for(const r of rs){
      const u=applyMove(chess,r);
      if(u.result){good=false;break;}
      const attacks={};
      for(const a of legalMoves(u)){
        const t3=applyMove(u,a);
        if(mate(t3,s.turn)){attacks[token(a)]={};continue;}
        if(t3.result||!inCheck(t3,t3.turn))continue;
        const defenses=legalMoves(t3);
        assert.ok(defenses.length);
        const fourth={};
        let all=true;
        for(const f of defenses){
          const win=finishes(applyMove(t3,f));
          if(!win.length){all=false;break;}
          fourth[token(f)]=win;
        }
        if(all)attacks[token(a)]=fourth;
      }
      if(!Object.keys(attacks).length){good=false;break;}
      line[token(r)]=attacks;
    }
    if(good)lines[token(m)]=line;
  }
  return lines;
}
function verify(q,all){
  const [m,n,...data]=q.tree;
  const tree=all[m];
  assert.ok(tree);
  assert.equal(Object.keys(tree).length,n);
  assert.ok(n>=1 && n<=3);
  for(let j=0;j<n;j++){
    const [r,a,k]=data.splice(0,3);
    const defense=tree[r][a];
    assert.equal(Object.keys(defense).length,k);
    assert.ok(k>=0 && k<=4);
    for(let h=0;h<k;h++){
      const [m4,m5]=data.splice(0,2);
      assert.ok(defense[m4].includes(m5));
    }
  }
  assert.equal(data.length,0);
}
function test(player,s,path,sims,all) {
  const play=(state,turns)=>{
    if(Date.now()>=until||existsSync(stop))throw Error('Paused');
    player.load(TRIALS[edition],1,turns);
    const {move,to}=player.reply(sims);
    const u=applyMove(state,get(state,move));
    if(to!=null)assert.equal(to,0);
    return {move,to,state:to==null?u:declareChange(u,'chess')};
  };
  const {move,to,state}=play(s,path);
  const first=to===0&&!!all[move];
  if(!first)return {move,to,first,complete:false};
  const branches=[];
  let complete=true;
  for(const [r,attacks] of Object.entries(all[move])) {
    const turns=[...path,[move,0],[+r,null]];
    const u=applyMove(state,get(state,+r));
    const third=play(u,turns);
    assert.equal(third.to,null);
    const b={reply:+r,attack:third.move,finish:[]};
    branches.push(b);
    const dfs=attacks[third.move];
    if(!dfs){complete=false;continue;}
    for(const [f,wins] of Object.entries(dfs)){
      const tt=[...turns,[third.move,null],[+f,null]];
      const v=applyMove(third.state,get(third.state,+f));
      const last=play(v,tt);
      assert.equal(last.to,null);
      b.finish.push([+f,last.move]);
      assert.equal(wins.includes(last.move),mate(last.state,s.turn));
      if(!wins.includes(last.move))complete=false;
    }
  }
  return {move,to,first,complete,branches};
}
const truth=tools?read(file('proof-five-frontier-b1')):null;
for(const q of source.cases){
  const {s,path}=replay(q);
  const base=truth?.positions.find(p=>p.history===q.history);
  if(tools)assert.ok(base);
  const all=tools?base.answers:answers(s);
  verify(q,all);
  const {history,ply,side,prefix}=q;
  let row={history,ply,side,prefix,answers:all};
  if(tools){
    const cache=new URL(history+'.json',root);
    const key=hash(JSON.stringify([result.assets,depth,row]));
    if(existsSync(cache)&&!process.argv.includes('--verify')){
      const saved=read(cache);
      assert.equal(saved.key,key);
      row=saved.row;
    }else{
      row={history};
      for(const [name,player] of ai) row[name]=depth.map(n=>test(player,s,path,n,all));
      if(save&&!existsSync(cache)){
        const tmp=new URL(history+'.tmp',root);
        writeFileSync(tmp,JSON.stringify({key,row}));
        renameSync(tmp,cache);
      }
    }
  }
  result.positions.push(row);
  if(tools)console.log(result.positions.length,history.slice(0,10));
}
assert.equal(result.positions.length,source.found);
if(tools) for(const name of ai.keys())for(const [i,d] of depth.entries()){
  const rows=result.positions.map(v=>v[name][i]);
  console.log(name,d,rows.filter(q=>q.first).length,rows.filter(q=>q.complete).length);
}
if(existsSync(output))assert.deepEqual(read(output),result);
else if(save)writeFileSync(output,JSON.stringify(result)+'\n',{flag:'wx'});
console.log('OK',name,result.positions.length,'positions');
