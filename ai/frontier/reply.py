"""同じ8設定で取りの特例だけを動かした対照試験。
python -m frontier.reply reply --n 120 --report
"""
import argparse
import numpy as np

from . import design
from .access import K,measure
from .arena import STORE,read
from .balance import moments,gates
from .contrast import read as grouped
from .core import rules
from .evidence import files,rates,store
from .measure import C

NAMES=("score","chess","go","reversi","two","first15","next15","first_reach","next_reach",
       "first_play","next_play","first_behind","next_behind","both15","crown","plies")
ARMS=("","f2d0","f2d1","f2d2","f4d0","f4d1","f4d2")


def measures(x,a,p):
    phase=x[:,C["phases"]]
    # 前15手、手を打つ前に劣勢。分子も分母も全局比を取ってから条件付きを別途算出する。
    turns=p[:,:,:,0,0,:].sum(axis=2)
    hit=turns[:,:,1]>0
    active=turns[:,:,0]>0
    use=turns[:,:,3]>0
    later=(a[:,:,K["switched"]]>0)&(a[:,:,K["switched"]]<=15)
    return np.column_stack([(x[:,3]+1)/2,*[x[:,5]==i for i in range(3)],phase==3,
                            *later.T,*hit.T,*use.T,*active.T,hit.all(1),
                            a[:,:,K["crown"]].sum(1)>0,x[:,8]]).astype(float)


def inputs(tag,n):
    target=design.reply()
    plan,env,by_group=grouped(tag)
    if list(plan)!=list(target) or any(not np.array_equal(rules(**target[k]),rules(**v)) for k,v in plan.items()):
        raise ValueError("取りの特例の対照案が一致しません")
    if set(env)!={"0-0","1-1"}:
        raise ValueError("2系列の別々の自己対局が必要です")
    group={}
    for name,cfg in env.items():
        if not cfg["settings"].get("paired_variants") or sum(t[1] for t in cfg["blocks"])!=n:
            raise ValueError("共通の乱数で事前指定局数の対局が必要です")
        a,p=[],[]
        for path in sorted((STORE/tag).glob(name+"-*.npz")):
            c,z,l=read(path)
            acc,periods=measure(path,c,z,l,3,True)
            ids=np.argsort(z[:,25])
            a.append(acc[ids])
            p.append(periods[ids])
        x=by_group[name]
        obs=measures(x,np.concatenate(a),np.concatenate(p))
        values={}
        actual={}
        for i,k in enumerate(plan):
            take=x[:,0]==i
            expected=np.tile([0,1,2],n)
            if not np.array_equal(x[take,1],expected) or not np.array_equal(x[take,2],np.repeat(np.arange(n)%2,3)):
                raise ValueError("席順の不一致")
            values[k]=obs[take].reshape(n,3,len(NAMES))
            actual[k]=x[take]
        group[name]=dict(values=values,actual=actual,env=cfg)
    return group


def effect(arms,ok):
    """全設定に共通する各対局番号・開始だけを使う。8設定の差を取ってから同じ種の中で平均。"""
    d=np.stack(arms,axis=0)
    v=d.mean(axis=0)
    score=[moments(v[ok[:,m],m,0]) for m in range(3)]
    row=dict(zip(NAMES[1:],(moments(c) for c in v[ok].T[1:])))
    return dict(by_start=score,**row,per_setting=[np.mean(t[ok],axis=0).tolist() for t in d])


def family(values,actual):
    names=[f"r{j}{suffix}" for suffix in ARMS for j in range(8)]
    n=len(values[names[0]])
    ok=np.logical_and.reduce([(actual[k][:,C["reason"]]!=9).reshape(n,3) for k in names])
    if not ok.any(axis=0).all():
        raise ValueError("各開始に共通の有効局が必要です")
    groups={k:[values[f"r{j}{k}"] for j in range(8)] for k in ARMS}
    averages={}
    for arm,items in groups.items():
        totals=np.stack(items)[:,ok,:].sum((0,1))
        count=dict(zip(NAMES,totals))
        cond={}
        for phase in ("first","next"):
            total=count[phase+"_behind"]
            cond[phase]={key:int(count[phase+"_"+key]) for key in ("behind","reach","play")}
            cond[phase]["chance"]=count[phase+"_reach"]/total if total else None
        scores=[float(np.mean(np.stack(items)[:,ok[:,m],m,0])) for m in range(3)]
        averages[arm or "none"]=dict(first=scores,behind=cond,
                means=dict(zip(NAMES[1:],(totals[1:]/(8*ok.sum())).tolist())))
    results={}
    for a,b in [("",x) for x in ARMS[1:]]+[(f"f{f}d0",f"f{f}d{d}") for f in (2,4) for d in (1,2)]:
        results[(a or "none")+"-to-"+b]=effect([y-x for x,y in zip(groups[a],groups[b],strict=True)],ok)
    return dict(completed=int(ok.sum()),skipped=int((~ok).sum()),settings=8,
                observed=averages,effect=results,raw={k:rates(gates(actual[k],C)) for k in names})


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--n",type=int,default=120)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    groups=inputs(o.tag,o.n)
    data=dict(tag=o.tag,n=o.n,fields=NAMES,files=files(STORE/o.tag),models={})
    for k,g in groups.items():
        d=family(g["values"],g["actual"])
        data["models"][k]=dict(environment=g["env"],**d)
        print(k,"共通の対局",d["completed"],"打切除外",d["skipped"])
        for z,m in d["observed"].items():
            out=m["means"]
            print(z,"得点/決着/劣勢時の機会/2回",
                  np.round(np.array([*m["first"],*[out[t] for t in NAMES[1:4]],
                                     *[r["chance"] for r in m["behind"].values()],out["two"]])*100,1))
    if o.report:
        store("reply-"+o.tag,data)


if __name__=="__main__":
    main()
