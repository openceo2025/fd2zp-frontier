// βの希望者同士で、開始と先後をサーバーが別々に割り付けた再戦の集計。
// 2手未満・中断・削除を除外せず、結果がない分を最小から最大まで動かす。
import type { Mode } from '@three-rules/engine';
import type { Row } from './beta-summary';

// 読み取り専用CLIはNode単独で走る。実行時にWeb用のエンジンを読み込まない。
const MODES:Mode[]=['chess','go','reversi'];
export interface Allocation { edition:string; start:Mode; n:number }
type Interval={lo:number;hi:number};
const score=(r:Row)=>r.game.result.winner===null ? .5:Number(r.game.result.winner===(r.game.modes[0]==='chess'?'W':'B'));
const clip=(v:number,lower:number)=>Math.min(1,Math.max(lower,v));
const diff=(x:Interval,y:Interval)=>({lo:x.lo-y.hi,hi:x.hi-y.lo});

/** 3つの開始と3つの差。条件・導出は docs/FRONTIER_EXPERIMENT.md の抽選再戦の項。 */
export function margin(n:number) {
  if (!Number.isSafeInteger(n) || n<=0) return null;
  const rho=2250, alpha=.05/6, v=n*9/4;
  return Math.sqrt((v+rho)*Math.log((v+rho)/(rho*alpha*alpha)))/n;
}

function spread(pairs:(Interval|null)[]) {
  if (pairs.some(x=>!x)) return null;
  const values=pairs as Interval[];
  return {minPoints:100*Math.max(0,...values.map(x=>Math.max(x.lo,-x.hi))),
    maxPoints:100*Math.max(...values.map(x=>Math.max(-x.lo,x.hi)))};
}

export function assignedScores(rows:Row[],book:Allocation[]) {
  if (book.some(({start,n})=>!MODES.includes(start) || !Number.isSafeInteger(n) || n<1)
    || new Set(book.map(r=>r.start)).size!==book.length ||
    new Set([...book.map(r=>r.edition),...rows.map(r=>r.game.edition)]).size>1) throw Error('Invalid assignment ledger');
  const assigned=rows.filter(x=>x.time.assigned);
  if (assigned.some(x=>x.time.autoStart || x.time.reverseOf!=null || !MODES.includes(x.game.modes[0]!)))
    throw Error('Conflicting assignment types');
  const n=book.reduce((a,b)=>a+b.n,0);
  const half=margin(n);
  const widen=(u:Interval | null,lower:number)=>{
    if (!u || half===null) return null;
    return {lo:clip(u.lo-half,lower),hi:clip(u.hi+half,lower)};
  };
  function analyze(strict:boolean) {
    const byStart=MODES.map(mode=>{
      const all=book.find(r=>r.start===mode)?.n??0;
      const sample=assigned.filter(x=>x.game.modes[0]===mode);
      if (sample.length>all) throw Error('More randomized games than assignments');
      const known=sample.filter(x=>!strict || !(x.time.abandoned || x.game.result.reason==='timeout'));
      const sum=known.reduce((a,b)=>a+score(b),0);
      const missing=all-known.length;
      // ここは分配時点の実得点の範囲。割付先が一度も選ばれなければ推定しない。
      const observed=all?{lo:sum/all,hi:(sum+missing)/all}:null;
      // 既知の割付確率(1/3)で中心化。分母は3種の総割付数。切り詰めは幅を足した後だけ。
      const center=n?{lo:.5+3*(sum-.5*all)/n,hi:.5+3*(sum+missing-.5*all)/n}:null;
      return {mode,allocated:all,recorded:sample.length,known:known.length,missing,
        first:known.length?sum/known.length:null,observed,center,confidence:widen(center,0)};
    });
    const comparisons=byStart.flatMap((a,i)=>byStart.slice(i+1).map(b=>{
      const observed=a.observed && b.observed ? diff(a.observed,b.observed):null;
      const center=a.center && b.center ? diff(a.center,b.center):null;
      return {a:a.mode,b:b.mode,observed,center,confidence:widen(center,-1)};
    }));
    return {byStart,comparisons,observedGap:spread(comparisons.map(q=>q.observed)),
      confidenceGap:spread(comparisons.map(q=>q.confidence))};
  }
  return {allocated:n,recorded:assigned.length,unknown:n-assigned.length,half,
    all:analyze(false),withoutTimeoutOrDisconnect:analyze(true)};
}
