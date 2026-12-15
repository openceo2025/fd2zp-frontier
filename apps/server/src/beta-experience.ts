// 終局後の任意回答。複数人の別々の高評価を、ひとりの体験に合成しない。
import type { BetaReply } from '@three-rules/protocol';

export interface Reaction {
  role: 'actor' | 'opponent';
  vote?: BetaReply['changes'][number];
  remaining: number;
  // 次の宣言がある場合、その手での理解がどちらの宣言によるかは区別できない。
  uninterrupted: number;
}

type Observed = boolean | null;
const high = (v?:number|null):Observed => v == null ? null : v >= 4;
const positive = (changes:Observed[]) => changes.every(x => x===true);

/** 回答済みだけの比率と、欠測であり得るすべての場合の範囲。信頼区間ではない。 */
export function jointRate(rows:Observed[][]) {
  const complete = rows.filter(v=> !v.includes(null));
  const yes = complete.filter(positive).length;
  const possible = rows.filter(v=> !v.includes(false)).length;
  return {
    n:rows.length, complete:complete.length, missing:rows.length-complete.length, yes,
    amongComplete:complete.length ? yes/complete.length : null,
    lower:rows.length ? yes/rows.length : null, upper:rows.length ? possible/rows.length : null,
  };
}

export function discovery(react:Reaction[]) {
  const two = (x:Reaction) => [high(x.vote?.surprise),high(x.vote?.clear)];
  return {
    surprisedAndUnderstood:jointRate(react.map(two)),
    after:[2,3,5].map(h=>{
      const eligible = react.filter(x => x.uninterrupted >= h);
      const shorter = react.filter(x=> x.remaining < h).length;
      const nextChange = react.length-shorter-eligible.length;
      const reports = eligible.map(x => x.vote?.understood);
      return {
        h, shorter, nextChange, eligible:eligible.length,
        instant:reports.filter(n=>n===0).length, never:reports.filter(n=>n===-1).length,
        later:reports.filter(n=>n!=null && n>h).length,
        inWindow:reports.filter(n=>n!=null && n>0 && n<=h).length,
        missing:reports.filter(n=>n==null).length,
        surprisedThenUnderstood:jointRate(eligible.map(x=>{
          const d = x.vote?.understood;
          return [...two(x), d==null?null:d>0 && d<=h];
        })),
      };
    }),
  };
}

export function optionsAndJoy(rows:{options?:number|null; enjoyed?:number|null}[]) {
  const both = rows.filter(x=>x.options!=null && x.enjoyed!=null);
  return {
    highBoth:jointRate(rows.map(x=>[high(x.options),high(x.enjoyed)])),
    // 選択肢が少なくても読み切る楽しみがあった対局が消えないよう、全組を残す。
    histogram:[1,2,3,4,5].map(options=>[1,2,3,4,5].map(enjoyed=>both.filter(
      x=>x.options===options && x.enjoyed===enjoyed).length)),
  };
}
