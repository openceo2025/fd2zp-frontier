"""開始を選べるゲームの合格条件。勝ち1、引分0.5、負け0。割合はすべて0〜1。
1つの試験で固定したAI集合・対戦割り・序盤生成についての近似区間。未知のAIや人には外挿しない。
"""
import itertools
import math
from statistics import NormalDist

import numpy as np

FIRST_MIN, FIRST_MAX, GAP, FINAL_MIN = .47, .53, .03, .20
PAIRS = list(itertools.combinations(range(3),2))
Z = NormalDist().inv_cdf(.95)
TOL = 1e-12


def point(first):
    a = np.asarray(first,dtype=float)
    if a.shape != (3,) or not np.isfinite(a).all() or np.any((a<0)|(a>1)):
        raise ValueError("3つの開始得点率が必要です")
    gap = float(np.ptp(a))
    fair = bool(a.min() >= FIRST_MIN-TOL and a.max() <= FIRST_MAX+TOL)
    same = gap <= GAP+TOL
    return dict(gap=gap, band_ok=fair, gap_ok=same, point_ok=fair and same)


def moments(a):
    a = np.array(a,dtype=float)
    if not len(a):
        return dict(n=0, value=None, se=None, lo=None, hi=None)
    p = float(a.mean())
    se = float(a.std(ddof=1)/math.sqrt(len(a))) if len(a)>1 else .5
    return dict(n=len(a), value=p, se=se, lo=p-Z*se, hi=p+Z*se)


def gates(x, c):
    """最終対局の実得点を使う。「点で範囲内」と「全ての片側検定が通る」を別に返す。
    打切りを勝ち/負けのどちらに割り当ててもよい場合の幅も示す。区間は局を独立とする近似。
    """
    starts, reason, final = (x[:,c[k]] for k in ("start","reason","final"))
    done = reason!=9
    if not np.all(np.isin(x[done,c["result"]],[-1,0,1])) or not np.isin(starts,[0,1,2]).all():
        raise ValueError("判定値を実得点として集計できません")
    vals = (1+x[:,c["result"]].astype(float))/2
    rows, finals = [], []
    for m in range(3):
        sel = starts==m
        v = vals[sel&done]
        if not len(v):
            raise ValueError("各開始に終局した対局が必要です")
        n = int(sel.sum())
        cut = n-len(v)
        f = moments(v)
        f.update(cut=cut, worst=float(v.sum()/n), best=float((v.sum()+cut)/n),
                 win=int((v==1).sum()), draw=int((v==.5).sum()), loss=int((v==0).sum()))
        rows.append(f)
        finals.append(moments(final[done]==m))
    diffs=[]
    for a,b in PAIRS:
        d=rows[a]["value"]-rows[b]["value"]
        se=math.hypot(rows[a]["se"],rows[b]["se"])
        diffs.append(dict(a=a,b=b,value=d,se=se,lo=d-Z*se,hi=d+Z*se))
    fixed = point([r["value"] for r in rows])
    bounds = max(max(abs(v["lo"]),abs(v["hi"])) for v in diffs)
    fair = all(r["lo"]>FIRST_MIN and r["hi"]<FIRST_MAX for r in rows)
    ended = min(f["value"] for f in finals) >= FINAL_MIN-TOL
    end_lo = min(f["lo"] for f in finals)
    return dict(**fixed,first=rows,diff=diffs,finals=finals,finals_ok=ended,cut=int((~done).sum()),
                gap_worst=float(max(a["best"]-b["worst"] for i,a in enumerate(rows) for j,b in enumerate(rows) if i!=j)),
                gap_bound=bounds,conditional_balance=bool(fair and bounds<GAP and done.all()),
                conditional_finals=bool(end_lo>FINAL_MIN and done.all()))


def clustered_moments(a, groups):
    """同じ棋譜・同じ序盤の群をまとめて平均の誤差を測る。重みは元の対局数のまま。"""
    a=np.asarray(a,dtype=float)
    if len(a)!=len(groups):
        raise ValueError("群と得点が不一致")
    out=moments(a)
    ids,inv,counts=np.unique(groups,return_inverse=True,return_counts=True)
    out.update(clusters=len(ids),effective_n=float(len(a)**2/(counts@counts)) if len(a) else 0,
               modal=float(counts.max()/len(a)) if len(a) else None)
    if len(ids)<2:
        out.update(se=None,lo=None,hi=None)
    else:
        sums=np.bincount(inv,weights=a-out["value"])
        se=math.sqrt((sums@sums)*len(ids)/(len(ids)-1))/len(a)
        out.update(se=se,lo=out["value"]-Z*se,hi=out["value"]+Z*se)
    return out


def opening_sensitivity(x,c,lines,horizon=8):
    """変更宣言は独立の1手に数えない。序盤が同じ棋譜を一群とした感度分析。"""
    starts=x[:,c["start"]].astype(int)
    complete=x[:,c["reason"]]!=9
    ids=[]
    keys={}
    for m,line in zip(starts,lines,strict=True):
        count=end=0
        for token in line:
            if token<=0xc000:
                count+=1
                if count>horizon:
                    break
            end+=1
        k=(m,line[:end].tobytes())
        ids.append(keys.setdefault(k,len(keys)))
    ids=np.array(ids)
    rows=[]
    for m in range(3):
        mask=(starts==m)&complete
        a=(x[mask,c["result"]].astype(float)+1)/2
        rows.append(clustered_moments(a,ids[mask]))
    widths=[]
    if all(r["se"] is not None for r in rows):
        for i,j in PAIRS:
            r,s=rows[i],rows[j]
            widths.append(abs(r["value"]-s["value"])+Z*math.hypot(r["se"],s["se"]))
    return dict(plies=horizon,first=rows,gap_bound=max(widths) if widths else None)
