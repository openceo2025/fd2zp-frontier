"""宣言の目先と数手後の利を、証明済みの勝敗と照合。人間の正答率とは別。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import numpy as np

from .core import State,ROOT,TO,REV,CHESS,rules
from .insight import probe
from .train import low_priority

HORIZONS=(0,2,3,5)


def measure(p,case):
    s=State(CHESS,p)
    for m in case["prefix"]:
        s.apply(m)
    if s.info()["ply"]!=case["ply"]:
        raise ValueError("手数が不一致")
    return {w:probe(s,TO+REV,w)[2:14].reshape(3,4) for w in (2,6)}


def ratio(a,b):
    return float(a/b) if b else None


def evidence(a,b,where,direction):
    # direction は切る利なら +1、見送る利なら -1。B不明でAが既に最低・最高の例を区別。
    if direction not in (1,-1):
        raise ValueError("比較の向き")
    same=where&(a==b)
    sign=direction*(a-b)
    positive=where&(sign>0)
    negative=where&(sign<0)
    unknown=where&np.isnan(b)
    can=unknown&(direction*a>-1)
    n=int(where.sum())
    if n!=int((positive|same|negative|unknown).sum()):
        raise ValueError("分類が一致しない")
    return dict(n=n,better=int(positive.sum()),same=int(same.sum()),worse=int(negative.sum()),
                unclear=int(unknown.sum()),possible=int(can.sum()),
                lo=ratio(positive.sum(),n),hi=ratio(positive.sum()+can.sum(),n))


def accuracy(values,a,b):
    strict=(a*b==-1)
    now=a[strict]==1
    p=values[strict]*a[strict]
    correct=.5+.5*np.sign(p)
    ra=ratio(correct[now].sum(),now.sum())
    rb=ratio(correct[~now].sum(),(~now).sum())
    return dict(n=len(p),hits=int((p>0).sum()),ties=int((p==0).sum()),right=ratio(correct.sum(),len(p)),
                switch=ra,wait=rb,balanced=(ra+rb)/2 if ra is not None and rb is not None else None,
                always=ratio(now.sum(),len(p)))


def summary(a,b,c,p):
    gap=p[:,0]-p[:,1]
    out=dict(accuracy={},release={},hold={},option={})
    for i,n in enumerate(HORIZONS):
        out["accuracy"][n]=accuracy(gap[:,i],a,b)
        for direction,key in [(1,"release"),(-1,"hold")]:
            visible=direction*gap[:,i]>=.10
            discovered=visible&(direction*gap[:,0]<.05)
            out[key][n]=dict(visible=evidence(a,b,visible,direction),
                             discovered=evidence(a,b,discovered,direction))
        option=p[:,1,i]-p[:,2,i]
        valid=(b==1)&(c==-1)
        known=(~np.isnan(b))&(~np.isnan(c))
        out["option"][n]=dict(proven=int(valid.sum()),seen=int((valid&(option>=.10)).sum()),
                              known_else=int((known&~valid).sum()),false=int((known&~valid&(option>=.10)).sum()))
    return out


def assess(rows,probes):
    a,b,c=np.array([[r["A"],r["B"]["score"],r["C"]["score"]] for r in rows],float).T
    distinct={}
    for i,q in enumerate(rows):
        k=tuple(q["prefix"])
        j=distinct.setdefault(k,i)
        if i!=j:
            if not np.array_equal([a[i],b[i],c[i]],[a[j],b[j],c[j]],equal_nan=True):
                raise ValueError("同じ局面で証明結果の不一致")
            for w in probes[i]:
                np.testing.assert_array_equal(probes[i][w],probes[j][w])
    unique=list(distinct.values())
    out={}
    for w in probes[0]:
        p=np.stack([q[w] for q in probes])
        out[w]=dict(all=summary(a,b,c,p),unique=summary(a[unique],b[unique],c[unique],p[unique]))
    return out


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--threads",type=int,default=2)
    parser.add_argument("--report",action="store_true")
    o=parser.parse_args()
    low_priority()
    root=ROOT/"reports"/"frontier-next"
    src=(root/"tempo-frontier-b1.json").read_bytes()
    saved=json.loads(src)
    rows=saved["rows"]
    params=rules(**saved["config"])
    with ThreadPoolExecutor(max_workers=o.threads) as pool:
        probes=list(pool.map(lambda row:measure(params,row),rows))
    results=assess(rows,probes)
    points=[dict(id=q["id"],values={w:np.round(z.astype(float),5).tolist() for w,z in row.items()})
            for q,row in zip(rows,probes)]
    data=dict(source=hashlib.sha256(src).hexdigest(),widths=results,values=points)
    out=(root if o.report else ROOT/"data"/"insight")/"sightline-frontier-b1.json"
    out.parent.mkdir(exist_ok=True,parents=True)
    out.write_text(json.dumps(data,separators=(",",":"),allow_nan=False)+"\n",encoding="utf8")
    for w,z in results.items():
        print("width",w)
        for level,s in z.items():
            print(level,"hit/balanced",[(round(q["right"]*100,1),round(q["balanced"]*100,1)) for q in s["accuracy"].values()])
        for k in ("release","hold"):
            print(k,z["all"][k][5]["discovered"])
        print("B-C",z["all"]["option"][5])


if __name__=="__main__":
    main()
