"""E3の同じ手を指した後、5手先までの読みで即行使と温存を選ぶ試験。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json

import numpy as np

from .core import State, rules
from .evidence import store
from .insight import probe
from .late import draw, MODELS, SPEC, REPORT, sha, prepare
from .late_stats import collect, contrast, interval, strata, value

H = (0,2,3,5)
WIDTH = (2,6)


def predictions(r,width):
    s = State(r["start"],rules(**SPEC["e3"]))
    a,b = r["branches"]["A"],r["branches"]["B"]
    if a[0]!=b[0]:
        raise ValueError("最初の手が違います")
    for token in r["prefix"]+[a[0]]:
        s.apply(token)
    if s.info()["turn"]!=r["actor"] or set(s.moves())!={a[1],b[1]}:
        raise ValueError("宣言できない盤")
    x = probe(s,a[1],width)
    # 駒と配置だけの2値の後、今切る、待つ、権利を失うそれぞれ0,2,3,5手の順。
    return x[2:6].astype(float)-x[6:10].astype(float)


def choose(delta):
    d = np.asarray(delta,dtype=float)
    if d.ndim!=2 or d.shape[1]!=4 or not np.isfinite(d).all() or (np.abs(d)>1).any():
        raise ValueError("読みの入力")
    return {"A":np.ones(len(d),bool),"B":np.zeros(len(d),bool),
            **{str(h):d[:,i]>=.10 for i,h in enumerate(H)}}


def gained(difference,first,second):
    """選んだ枝が共通なら、結果が打切りでも差はゼロ。"""
    lo,hi = difference
    x = first & ~second
    y = ~first & second
    return np.where(x,lo,np.where(y,-hi,0)),np.where(x,hi,np.where(y,-lo,0))


def compare(picks,a,b,diff,groups):
    out = {}
    for name,pick in picks.items():
        scores = tuple(np.where(pick,x,y) for x,y in zip(a,b,strict=True))
        rate = value((pick,pick),groups)["min"]
        est = value(scores,groups)
        gain = {k:value(gained(diff,pick,picks[k]),groups) for k in ("A","B","0") if k!=name}
        out[name] = dict(cut=rate,score=[est["min"],est["max"]],gain=gain)
    return out


def first_seen(d,picks,positive,negative,keys,groups):
    mask = np.abs(d[:,0])<.05
    out = {}
    for h in ("2","3","5"):
        first = mask & picks[h]
        mask = mask & ~first
        retained = first & picks["5"]
        tags = dict(seen=first,still5=retained,plus=first&positive,minus=first&negative,
                    stillPlus=retained&positive,stillMinus=retained&negative)
        out[h] = {k:dict(n=int(x.sum()),pct=value((x,x),groups)["min"],ids=keys[x].tolist())
                  for k,x in tags.items()}
    return out


def pool(items):
    return tuple(np.mean(x,axis=0) for x in zip(*items,strict=True))


def favorable(diff,tests,groups):
    for name in ("A","B","0"):
        lo,_ = gained(diff,tests["5"],tests[name])
        effect = sum(w*lo[i].mean() for i,w,n in groups)
        variance = sum(w*w*(1-len(i)/n)*lo[i].var(ddof=1)/len(i) for i,w,n in groups)
        yield name,float((effect-1.645*variance**.5)*100)


def summarize(part,d,data,late):
    ids = np.array([r["key"] for r in part])
    cats = np.array([(r["start"],r["paired"]) for r in part])
    groups = strata(cats,late)
    if len(set(ids))!=len(part):
        raise ValueError("重複した元対局")
    fields = ("start","ply","paired","margin")
    bounds = {}
    for m in MODELS:
        rows = [data[m][(r["key"],late)] for r in part]
        if any(any(item["fields"][k]!=r[k] for k in fields)
               or item["moves"]["A"]!=r["branches"]["A"][0]
               for item,r in zip(rows,part,strict=True)):
            raise ValueError("元対局と指し直しの照合")
        a,b = ([r["score"][k] for r in rows] for k in ("A","B"))
        bounds[m] = (interval(a),interval(b),contrast(a,b))
    all_a,all_b,diff = [pool(v) for v in zip(*bounds.values(),strict=True)]
    tests = choose(d)
    ans = compare(tests,all_a,all_b,diff,groups)
    lower = dict(favorable(diff,tests,groups))
    by_model = {m:compare(tests,*v,groups) for m,v in bounds.items()}
    by_start = [compare(tests,all_a,all_b,diff,[(i,3*w,n) for i,w,n in groups if cats[i[0],0]==j])
                for j in range(3)]
    pos = np.all([v[2][0]>0 for v in bounds.values()],axis=0)
    neg = np.all([v[2][1]<0 for v in bounds.values()],axis=0)
    seen = first_seen(d,tests,pos,neg,ids,groups)
    return dict(n=len(ids),total=ans,byModel=by_model,byStart=by_start,firstSeen=seen,
                lower5={k:round(v,4) for k,v in lower.items()},passed5=min(lower.values())>0)


def review(width,rows,data,threads):
    with ThreadPoolExecutor(max_workers=threads) as tp:
        d = np.array(list(tp.map(lambda r:predictions(r,width),rows)))
    if len(d)!=432:
        raise ValueError("元対局数")
    result = {}
    when = np.array([r["ply"]>=31 for r in rows])
    for late in (False,True):
        key = "late" if late else "early"
        part = [rows[i] for i in np.flatnonzero(when==late)]
        result[key] = out = summarize(part,d[when==late],data,late)
        print(width,key,out["n"],"cut/score",
              *[(k,v["cut"],v["score"]) for k,v in out["total"].items()],"lower5",out["lower5"])
    result["delta"] = [[r["key"],r["ply"],*row] for r,row in zip(rows,d.tolist(),strict=True)]
    return result


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--threads",type=int,default=2,choices=range(1,7))
    p.add_argument("--report",action="store_true")
    a = p.parse_args()
    prepare(a.threads)
    path = REPORT/"late-games.json"
    obj = json.loads(path.read_text(encoding="utf8"))
    data = {k:collect(v["results"]) for k,v in obj.items()}
    rows = draw()["e3"]
    result = {str(w):review(w,rows,data,a.threads) for w in WIDTH}
    if a.report:
        store("late-reader",dict(data=sha(path),primary=result["2"]["early"]["passed5"],widths=result))


if __name__=="__main__":
    main()
