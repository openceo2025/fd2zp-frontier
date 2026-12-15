"""同じ棋譜・選手で分岐の得点を引き算し、抽出の偏りを戻す。"""
import argparse
from collections import Counter
import json

import numpy as np

from .evidence import store
from .late import COUNTS, MODELS, REPORT, sha


def collect(rows):
    pooled = {}
    for row in rows:
        key = row["key"],row["ply"]>=31
        fields = {k:row[k] for k in ("start","ply","paired","margin")}
        obj = pooled.setdefault(key,{"fields":fields,"score":{},"times":{},"moves":{}})
        if obj["fields"]!=fields:
            raise ValueError("同一局面の対応")
        for f in ("score","times","moves"):
            for k,v in row[f].items():
                label = k if row["rule"]=="e3" else "old"+k
                if label in obj[f]:
                    raise ValueError("重複")
                obj[f][label] = v
    for (game,late),r in pooled.items():
        if ((set(r["score"])!=({"A","B","F","H"} if late else {"A","B","F","H","L","oldB","oldF"}))
                or any(v not in (0,.5,1,None) for v in r["score"].values())
                or len({v for k,v in r["moves"].items() if k not in ("F","oldF")})!=1
                or (not late and r["fields"]["paired"]!=int((game,True) in pooled))
                or (late and (game,False) not in pooled)):
            raise ValueError("比較の組み合わせ")
    return pooled


def classify(times,ply):
    if times is None:
        return "unused"
    if times<ply:
        raise ValueError("変更時期")
    if times==ply:
        return "now"
    return "middle" if times<31 else "end"


def strata(cols,both):
    N = np.array(COUNTS)
    sizes = N.copy()
    if both:
        sizes[:,0] = 0
    weights = sizes/sizes.sum(axis=1)[:,None]/3
    groups = []
    for (m,s),w in np.ndenumerate(weights):
        if w==0:
            continue
        idx = np.flatnonzero((cols[:,0]==m)&(cols[:,1]==s))
        if len(idx)!=48:
            raise ValueError("層の局数")
        groups.append((idx,w,int(sizes[m,s])))
    if sum(len(i) for i,w,n in groups)!=len(cols):
        raise ValueError("余分な層")
    return groups


def interval(x):
    x = np.asarray(x,dtype=float)
    return np.nan_to_num(x,nan=0.),np.nan_to_num(x,nan=1.)


def contrast(left,right):
    a,b = interval(left)
    c,d = interval(right)
    return a-d,b-c


def value(bounds,groups):
    """点推定と打切り幅。抽出誤差は固定の過去候補集団内での近似。"""
    lo,hi = map(np.asarray,bounds)
    if np.any(lo>hi):
        raise ValueError("端点")
    result = {}
    for x,label in ((lo,"min"),(hi,"max")):
        mean = sum(w*x[i].mean() for i,w,n in groups)
        v = sum(w*w*(1-len(i)/n)*x[i].var(ddof=1)/len(i) for i,w,n in groups)
        result[label] = round(float(100*mean),3)
        result[label+"SE"] = round(float(100*v**.5),3)
    # 開始別の部分集団では、生の件数もその開始に限る。
    subset = np.concatenate([i for i,w,n in groups])
    lo,hi = lo[subset],hi[subset]
    return dict(result,unresolved=int((lo!=hi).sum()),plus=int((lo>0).sum()),minus=int((hi<0).sum()),
                equal=int(((lo==0)&(hi==0)).sum()))


def joint(results,groups,ids):
    (lo1,hi1),(lo2,hi2) = (results[m] for m in MODELS)
    x = dict(plus=(lo1>0)&(lo2>0),minus=(hi1<0)&(hi2<0),opposite=((lo1>0)&(hi2<0))|((hi1<0)&(lo2>0)))
    out = {"mean":value(((lo1+lo2)/2,(hi1+hi2)/2),groups)}
    for k,v in x.items():
        out[k] = dict(count=int(v.sum()),pct=value((v,v),groups)["min"],ids=ids[v].tolist())
    return out


def stats(data):
    out = {}
    scores = {}
    for key in ("early","paired","late"):
        late = key=="late"
        chosen = sorted(k for k,r in data[MODELS[0]].items() if k[1]==late and (
                         key=="early" or r["fields"]["paired"]))
        ids = np.array([i for i,l in chosen])
        fields = [data[MODELS[0]][i]["fields"] for i in chosen]
        groups = strata(np.array([[e["start"],e["paired"]] for e in fields]),key!="early")
        entry = dict(n=len(ids),models={},joint={})
        out[key] = entry
        if key!="early":
            if key=="paired":
                previous_ids = ids
            elif not np.array_equal(ids,previous_ids):
                raise ValueError("前後の対応")
        diffs = [("A","B"),("A","H"),("B","H"),("F","B")]
        if not late:
            diffs.extend([("A","L"),("B","L"),("L","H"),("F","oldF"),("B","oldB")])
        computed = {a+"-"+b:{} for a,b in diffs}
        if late:
            computed["lateAB-earlyAB"] = {}
        for m in MODELS:
            rows = [data[m][i] for i in chosen]
            if fields!=[r["fields"] for r in rows]:
                raise ValueError("選手間の局面")
            x = {k:[r["score"][k] for r in rows] for k in rows[0]["score"]}
            scores[key,m] = x
            when = {k:[classify(r["times"][k],r["fields"]["ply"]) for r in rows] for k in x}
            totals = {k:dict(Counter(v)) for k,v in when.items()}
            acts = {k:value(interval(x[k]),groups) for k in x}
            obj = dict(scores=acts,changes=totals,diff={},byStart={},startDetail={})
            entry["models"][m] = obj
            for a,b in diffs:
                computed[a+"-"+b][m] = contrast(x[a],x[b])
            if late:
                e = scores["paired",m]
                lo,hi = computed["A-B"][m]
                l,h = contrast(e["A"],e["B"])
                computed["lateAB-earlyAB"][m] = (lo-h,hi-l)
            for name,vals in computed.items():
                obj["diff"][name] = value(vals[m],groups)
                obj["byStart"][name] = []
                obj["startDetail"][name] = []
                for mode in range(3):
                    wts = [(i,w*3,n) for i,w,n in groups if fields[i[0]]["start"]==mode]
                    est = value(vals[m],wts)
                    obj["startDetail"][name].append(est)
                    obj["byStart"][name].append([est["min"],est["max"]])
        for name,vals in computed.items():
            entry["joint"][name] = joint(vals,groups,ids)
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    a = p.parse_args()
    path = REPORT/"late-games.json"
    obj = json.loads(path.read_text(encoding="utf8"))
    report = stats({k:collect(v["results"]) for k,v in obj.items()})
    for tag,r in report.items():
        for k,row in r["joint"].items():
            print(tag,k,*(r["models"][m]["diff"][k]["min"] for m in MODELS),
                  row["mean"]["min"],row["mean"]["max"],row["plus"]["count"],row["minus"]["count"])
    if a.report:
        store("late",dict(data=sha(path),stats=report))


if __name__=="__main__":
    main()
