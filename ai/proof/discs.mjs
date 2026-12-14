// C++のビット演算と独立のリバーシ終盤検算。周囲1列を壁で囲む。
// 返り値は手番から見た最終石差。終局時の空きマスを勝者に足さない。
const directions=[-11,-10,-9,-1,1,9,10,11];
const grid=Array.from({length:64},(_,i)=>11+10*(i>>3)+(i&7));
const corner=new Set([11,18,81,88]);

export function discs(state,{signOnly=false,onRoot=null}={}) {
  const board=new Int8Array(100).fill(2);
  const empties=[];
  const stack=new Int16Array(64*17);
  let used=0;
  let pieces=0;
  for (let i=0;i<64;i++) {
    const at=grid[i],p=state.board[i];
    const k=board[at]=p?.color==='W'?1:p?.color==='B'?-1:0;
    if (!k) empties.push(at);
    pieces+=k;
  }
  if (empties.length>15) throw Error('終盤に限定');
  empties.sort((a,b)=>Number(corner.has(b))-Number(corner.has(a)));
  function capture(at,c) {
    for (const d of directions) {
      let j=at+d;
      if (board[j]!==-c) continue;
      do j+=d; while (board[j]===-c);
      if (board[j]!==c) continue;
      for (let i=at+d;i!==j;i+=d) stack[used++]=i;
    }
  }
  function solve(c,delta,passed,lo,hi) {
    const mark=used;
    let best=-65;
    for (const at of empties) {
      if (board[at]) continue;
      capture(at,c);
      if (used===mark) continue;
      board[at]=c;
      for(let i=mark;i<used;i++) board[stack[i]]=c;
      const v=-solve(-c,-delta-1-2*(used-mark),false,-hi,-lo);
      board[at]=0;
      while(used>mark) board[stack[--used]]=-c;
      if (v>best) best=v;
      if (best>=hi) return best;
      if (lo<best) lo=best;
    }
    if (best!==-65) return best;
    return passed?delta:-solve(-c,-delta,true,-hi,-lo);
  }
  const color=state.turn==='W'?1:-1;
  if (onRoot) {
    const legal=[];
    for (const at of empties) {
      capture(at,color);
      if (used) legal.push(grid.indexOf(at));
      used=0;
    }
    onRoot(legal.sort((a,b)=>a-b));
  }
  const value=solve(color,pieces*color,false,signOnly?-1:-65,signOnly?1:65);
  return signOnly?Math.sign(value)||0:value;
}
