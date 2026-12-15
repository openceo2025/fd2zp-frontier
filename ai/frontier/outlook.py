"""選考時に固定した予測は、新しい学習時点の実得点を何ポイント外したか。"""
import argparse
import json

import numpy as np

from .balance import gates, TOL
from .contrast import read
from .evidence import REPORT,store
from .selection import load,screen

SHIFTS=(("lab/succession-a/s024","lab/school-a/s050"),
        ("lab/seed-b/s040","lab/school-b/s052"))
LABELS=("firstC","firstG","firstR","endC","endG","endR")


def diagnose(predicted,measured,se=None,anchor=None,constant=None):
    """観測値から予測を引く。欠測は比較ごとに母数から外す。"""
    p,y=np.asarray(predicted,float),np.asarray(measured,float)
    if p.shape!=y.shape or p.ndim!=1:
        raise ValueError("予測と実測の次元が異なります")
    use=np.isfinite(p)&np.isfinite(y)
    v,w=p[use],y[use]
    if not len(w):
        return dict(n=0)
    def stats(delta):
        return dict(bias=float(delta.mean()),mae=float(abs(delta).mean()),
                    rmse=float(np.sqrt(np.mean(delta**2))))
    result=dict(n=len(w),predicted=float(v.mean()),observed=float(w.mean()),
                error=stats(w-v),centered=stats(w-w.mean()),
                match=float(np.mean(np.abs(w-v)<=.03+TOL)))
    if len(w)>1 and np.std(w)>1e-12 and np.std(v)>1e-12:
        result["r"]=float(np.corrcoef(w,v)[0,1])
    if anchor is not None:
        result["wave"]=stats(w-anchor)
    if constant is not None:
        result["constant"]=stats(w-constant)
    if se is not None:
        errors=np.asarray(se,float)[use]
        if not np.all(np.isfinite(errors)) or (errors<0).any():
            raise ValueError("試行誤差")
        result["rms_se"]=float(np.sqrt(np.mean(errors**2)))
    return result


def measured(x):
    b=gates(x,dict(start=1,reason=4,final=5,result=3))
    fields=b["first"]+b["finals"]
    a=[r["value"] for r in fields]
    # 中止した対局があっても、勝敗または決着の両端を併記。
    worst=max(.47-min(r["worst"] for r in b["first"]),
              max(r["best"] for r in b["first"])-.53,b["gap_worst"]-.03,
              .2-min(a[3:])*(1-b["cut"]/len(x)))
    return dict(values=a,se=[r["se"] for r in fields],n=len(x),cut=b["cut"],gap=b["gap"],
                excess=max(.47-min(a[:3]),max(a[:3])-.53,b["gap"]-.03,.2-min(a[3:])),
                conservative=worst,
                interval=bool(b["conditional_balance"] and b["conditional_finals"]))


def panel(plan,env,data,n,expected):
    if not set(env)==set(data):
        raise ValueError("足りない対戦")
    out={}
    for key,v in env.items():
        settings=v["settings"]
        models=settings["nets"]
        if len(models)!=1 or models[0] in out:
            raise ValueError("同一AI同士に限ります")
        x=data[key]
        if len(x)!=len(plan)*3*n or any(settings.get(k)!=z for k,z in expected.items()):
            raise ValueError(("探索条件または試合数",key))
        rows={}
        for j,name in enumerate(plan):
            arm=x[x[:,0]==j]
            if any(np.count_nonzero(arm[:,1]==m)!=n for m in range(3)):
                raise ValueError("各案・開始の局数が不一致")
            rows[name]=measured(arm)
        out[models[0]]=rows
    return out


def contrast(rows,keys):
    def worst(v):
        return max(r["conservative"] for r in v)
    order=sorted(keys,key=lambda k:(worst([m[k] for m in rows.values()]),k))
    return dict(best=order[:5],point=[k for k in order if worst([m[k] for m in rows.values()])<=TOL],
                interval=[k for k in order if all(m[k]["interval"] for m in rows.values())],
                max_gap={k:max(m[k]["gap"] for m in rows.values()) for k in order})

def evaluate():
    forecast=json.loads((REPORT/"forecast-forge.json").read_text(encoding="utf8"))
    original=json.loads((REPORT/"plan-forge.json").read_text(encoding="utf8"))
    plan,env,data=read("forge")
    if original!=plan:
        raise ValueError("凍結した候補と違うルール")
    targets=forecast["forecast"]
    names=list(targets)
    if len(names)!=45 or set(plan)-set(names)!={"v12","v13","wave"}:
        raise ValueError("選抜候補の数が変わりました")
    rows=panel(plan,env,data,140,dict(sims=20,pro=[4000,7,3],judge=[12000,8,8],
                                     consult=3,paired_variants=True,features="cycle-2"))
    if sorted(rows)!=sorted(new for old,new in SHIFTS):
        raise ValueError("意図しないAI")
    stats={}
    for old,new in SHIFTS:
        p=np.array([targets[name]["estimates"][old] for name in names])
        y=np.array([rows[new][name]["values"] for name in names])
        err=np.array([rows[new][name]["se"] for name in names])
        anchor=rows[new]["wave"]["values"]
        s={t:diagnose(p[:,i],y[:,i],err[:,i],anchor[i],.5 if i<3 else None)
           for i,t in enumerate(LABELS)}
        s["first"]=diagnose(p[:,:3].flatten(),y[:,:3].flatten(),err[:,:3].flatten(),constant=.5)
        s["gap"]=diagnose(np.ptp(p[:,:3],axis=1),np.ptp(y[:,:3],axis=1))
        stats[new]=s
    cards=screen({"forge":load("forge",2)})
    diagnostics={}
    for i,axis in enumerate(forecast["axes"]):
        diagnostics[axis]=diagnose([targets[k]["proxies"][i] for k in names],
                                   [cards[k]["axes"][axis] for k in names])
    excess=diagnose([targets[k]["worst"] for k in names],
                    [max(a[k]["excess"] for a in rows.values()) for k in names])
    return dict(settings=env,actual=rows,diagnostics=stats,experience=diagnostics,
                sanity=contrast(rows,names),excess=excess)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    result=evaluate()
    for k,row in result["diagnostics"].items():
        print(k,*[round(row[label]["error"]["mae"]*100,2) for label in LABELS])
    print("best",result["sanity"]["best"],"point",result["sanity"]["point"])
    if o.report:
        store("outlook-forge",result)
