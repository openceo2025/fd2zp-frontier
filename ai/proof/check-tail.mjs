// Web版の盤配列で、白を起点とし、相手の手番がきても符号を反転せずに全手順を読む。
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { setPriority, constants } from 'node:os';
const hook=registerHooks({resolve(s,c,next){if(s.startsWith('./')&&!s.endsWith('.ts'))s+='.ts';return next(s,c)}});
const {reversiFlips,reversiLegalPoints}=await import('../../packages/engine/src/reversi.ts');
hook.deregister();
setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL);
const file=process.argv[2]??'tail-pure-8';
assert.match(file,/^tail-[a-z0-9-]+$/);
const data=JSON.parse(readFileSync(new URL('../reports/frontier-next/'+file+'.json',import.meta.url),'utf8'));
let visited=0,forced=0;
function read(board,color) {
  visited++;
  const other=color==='W'?'B':'W', w=color==='W';
  const moves=reversiLegalPoints(board,color);
  if(!moves.length) {
    if(reversiLegalPoints(board,other).length) {
      forced++;
      const child=read(board,other);
      return {...child,options:[child]};
    }
    const v=Math.sign(board.reduce((n,x)=>n+(!x?0:x.color==='W'?1:-1),0)) || 0;
    return {v,white:v,black:v,mask:1<<(v+1)};
  }
  const values=moves.map(at=>{
    const b=board.slice();
    b[at]={color};
    for (const x of reversiFlips(board,at,color)) b[x]={color};
    const {v,white,black,mask}=read(b,other);
    return {v,white,black,mask};
  });
  const a=values.map(c=>c.v),wr=values.map(c=>c.white),br=values.map(c=>c.black);
  // whiteは白が1度どの手でも選ばされる場合、blackは黒が1度選ばされる場合。
  return { v:w?Math.max(...a):Math.min(...a),
    white:w?Math.min(...a,Math.max(...wr)):Math.min(...wr),
    black:w?Math.max(...br):Math.max(...a,Math.min(...br)),
    mask:values.reduce((x,y)=>x|y.mask,0), options:values };
}
for(const [me,opp,...expected] of data.sample) {
  const b=Array.from({length:64},(_,j)=>
    BigInt('0x'+me)&(1n<<BigInt(j))?{color:'W'}:BigInt('0x'+opp)&(1n<<BigInt(j))?{color:'B'}:null);
  const {v,white,black,mask,options}=read(b,'W');
  assert.deepEqual([v,white,black,mask,options.length,options.filter(c=>c.black>=0).length,
    options.filter(c=>c.black>0).length,options.filter(c=>c.v>=0).length],expected);
}
console.log('OK',file,data.sample.length,{visited,forced});
