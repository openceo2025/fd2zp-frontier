// 早い手で置く駒を一対だけ交換したとき、切り札の正解が反転する作例を検算する。
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { mobilePlayer } from '../../apps/web/src/game/portable-runtime.ts';
import {
  base,playTurn,BETA1,declineChange,declareChange,opposite,perform,token,
  compareTwins,check,children,
} from './short-proof.mjs';
const book = JSON.parse(readFileSync(new URL('kind-pair.json',base),'utf8'));
const hash = x=>createHash('sha256').update(Buffer.from(x)).digest('hex');
const bytes = name=>Uint8Array.from(readFileSync(new URL('../../apps/web/src/game/portable/'+name,import.meta.url))).buffer;
const until = Date.parse(process.env.FRONTIER_UNTIL_UTC??'');
function swap(line,[a,b]) {
  const t = line.slice();
  t[a] = (line[b]&~63)+(line[a]&63);
  t[b] = (line[a]&~63)+(line[b]&63);
  return t;
}
// 温存後の仮定。以降は本人が一度も切らないとき、相手の3手以内の勝ちを再確認する。
function noCall(s,actor,d=3) {
  if (s.result) return s.result.winner===opposite(actor);
  if (!d) return false;
  const options = children(s).filter(q=>s.turn!==actor || !q.change);
  assert.ok(options.length);
  const test = q=>noCall(playTurn(s,q.move,q.change),actor,d-1);
  return s.turn===actor ? options.every(test) : options.some(test);
}
const puzzles=book.map(({origin,first,second,move,change},i)=>{
  const a = swap(origin,first), b = swap(a,second);
  const pair = [a,b].map((s,j)=>({line:[...s,move],change:j===0?change:!change,calls:[]}));
  return i===1 ? pair.reverse() : pair;
});
const suites=puzzles.map((p,i)=>{
  const {twins,different,swaps} = compareTwins(p);
  assert.deepEqual(different,book[i].changed);
  const s = twins[0].s;
  for (const t of twins) {
    for (const field of ['reserves','removed','kingPlaced','modes','nextId','go','chess','first'])
      assert.deepEqual(t.s[field],s[field]);
    assert.deepEqual(t.s.board.map(q=>q?.id),s.board.map(q=>q?.id));
  }
  const results=twins.map(({s,change})=>{
    const cut = declareChange(s,'chess'), stay = declineChange(s);
    assert.ok(noCall(stay,s.turn));
    const fire = check(cut,change?s.turn:opposite(s.turn));
    const wait = check(stay,change?opposite(s.turn):s.turn);
    console.log(i+1,swaps,s.log.length,change,fire.proof.plies,wait.proof.plies,fire.paths+wait.paths);
    return {fire,wait,lossWithoutLaterDeclaration:true};
  });
  return {swaps,different,results};
});
const practice=[];
// 判定だけでなく、同じ側を最後まで指し、間の相手の応手は全て別に試す。
// 4手以内に終わらなかった枝は未解決。別の好手までは否定しない。
function continuePlay(ai,s,history,sims,actor,depth) {
  if (s.result) return {end:s.result.winner===actor?'W':s.result.winner?'L':'D'};
  if (!depth) return {end:'?'};
  let options = children(s);
  if (s.turn===actor) {
    ai.load(BETA1,1,history);
    const {move,to}=ai.reply(sims);
    options=options.filter(q=>move===token(q.move) && to===(q.change?0:null));
    assert.equal(options.length,1);
  }
  assert.ok(options.length);
  return {moves:options.map(q=>{
    const pick=[token(q.move),q.change?0:null];
    const child=playTurn(s,q.move,q.change);
    return {pick,...continuePlay(ai,child,[...history,pick],sims,actor,depth-1)};
  })};
}
function result(node) {
  return node.end ? node.end : node.moves.map(result).join('');
}
const models=[];
for (const [name,binary,weight] of [['A50','a50.wasm','a50.bin'],['B40','player.wasm','b40.bin']]) {
  const wasm=bytes(binary), weights=bytes(weight);
  const ai=await mobilePlayer(wasm,weights);
  models.push({name,binary:hash(wasm),weights:hash(weights)});
  for (const pair of puzzles) {
    for (const puzzle of pair) {
      const history=[];
      for (const n of puzzle.line.slice(0,-1)) {
        if(n<=0xc000) history.push([n,null]);
        else if(n>0xc001) history.at(-1)[1]=n-0xc002;
      }
      const plays=[];
      const {twins}=compareTwins(pair);
      const {s}=twins[pair.indexOf(puzzle)];
      const answers = [8,64,256].map(sims=>{
        if (Date.now()>=until || existsSync(new URL('../models/stop',import.meta.url))) throw Error('Paused');
        ai.load(BETA1,1,history);
        const m=ai.verify(sims,puzzle.line.at(-1)).move;
        assert.ok([0xc001,0xc002].includes(m));
        const call=m===0xc002;
        const branch=call?declareChange(s,'chess'):declineChange(s);
        const trace=continuePlay(ai,branch,[...history,[puzzle.line.at(-1),call?0:null]],sims,s.turn,4);
        ai.load(BETA1,1,history);
        const free=ai.reply(sims);
        const outcomes=result(trace);
        plays.push({sims,free,call,trace,outcomes,allWin:/^W+$/.test(outcomes)});
        return call;
      });
      console.log(name,puzzle.change,...plays.map(q=>[q.call===puzzle.change,q.free.move===puzzle.line.at(-1),q.outcomes]));
      practice.push({name,index:puzzles.indexOf(pair),side:pair.indexOf(puzzle),plays});
      puzzle.calls.push(answers);
    }
  }
}
const report={trial:BETA1,source:hash(JSON.stringify(book)),models,suites,calls:puzzles.map(p=>p.map(q=>q.calls))};
// 第2問だけの追試。片方で残った勝ち筋、もう片方で両者が逃した昇格詰めを調べる。
const extra=[];
const {twins:lesson}=compareTwins(puzzles[1]);
for (const [name,binary,weight] of [['A50','a50.wasm','a50.bin'],['B40','player.wasm','b40.bin']]) {
  const ai=await mobilePlayer(bytes(binary),bytes(weight));
  for (const [i,{line,s}] of lesson.entries()) {
    const prefix=[];
    for (const n of line) {
      if(n<=0xc000) prefix.push([n,null]);
      else if(n>0xc001) prefix.at(-1)[1]=n-0xc002;
    }
    let root;
    if (i===0) {
      prefix.at(-1)[1]=0;
      root=perform(declareChange(s,'chess'),772);
    } else {
      prefix.push([33149,null],[33140,0]);
      root=[33149,33140,0xc002,772].reduce(perform,declineChange(s));
    }
    prefix.push([772,null]);
    assert.equal(root.turn,'B');
    const mates=children(root).filter(q=>playTurn(root,q.move).result?.winner==='B').map(q=>token(q.move));
    assert.deepEqual(mates.sort(),[16523,16781,16783].sort());
    const other=perform(root,1436);
    const proof=check(other,'B');
    assert.equal(proof.proof.plies,2);
    const trials=[8,64,256].map(sims=>{
      const path=continuePlay(ai,root,prefix,sims,'B',5);
      console.log(name,i,sims,result(path));
      return {sims,path};
    });
    extra.push({name,i,mates,proof,trials});
  }
}
for (const [url,value] of [[new URL('kind-pair-checked.json',base),report],
    [new URL('kind-follow.json',base),extra],
    [new URL('kind-play.json',base),practice],
    [new URL('../../apps/web/src/study/kind-pair.json',import.meta.url),puzzles]]) {
  if (existsSync(url)) assert.deepEqual(JSON.parse(readFileSync(url,'utf8')),value);
  else if (process.argv.includes('--save')) writeFileSync(url,JSON.stringify(value)+'\n',{flag:'wx'});
  else throw Error('Run --save first');
}
