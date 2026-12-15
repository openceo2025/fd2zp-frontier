"""固定した対戦割で、打切りを両端に置いた開始得点率・差・決着率。
事前の全局完走を必要とする検査は balance.gates のまま。ここは感度分析。
"""
import argparse
import json
import math
from pathlib import Path

import numpy as np

from .balance import FIRST_MIN,FIRST_MAX,GAP,FINAL_MIN,PAIRS,Z,gates
from .contrast import read,STORE

C=dict(start=1,result=3,reason=4,final=5)
# 各局の重み (組×開始×席のセル内の1/nをさらにセル数で割った値) で計算
ALPHA=.05


def ends(terms):
    """各独立セル内は一様。各項は (係数, 下側標本, 上側標本)。"""
    low=high=left=right=mass=0.
    n=0
    for w,lo,hi in terms:
        lo=np.asarray(lo,dtype=float)
        hi=np.asarray(hi,dtype=float)
        if (lo.shape!=hi.shape or lo.ndim!=1 or len(lo)<2 or not math.isfinite(w)
                or not ((lo>=0)&(lo<=hi)&(hi<=1)).all()):
            raise ValueError("端点または標本数")
        if w<0:
            lo,hi=hi,lo
        k=w*w/len(lo)
        low+=w*float(lo.mean())
        high+=w*float(hi.mean())
        left+=k*float(lo.var(ddof=1))
        right+=k*float(hi.var(ddof=1))
        mass+=k
        n+=len(lo)
    if not mass:
        raise ValueError("空の比較")
    d=math.sqrt(.5*math.log(1/ALPHA)*mass)
    return dict(n=n,worst=low,best=high,
                lo=low-Z*math.sqrt(left),hi=high+Z*math.sqrt(right),
                bounded_lo=low-d,bounded_hi=high+d)


def contrast(groups):
    """groups は案を1つに絞ってから渡す。組ごとの成績を等分、さらに先後を等分。"""
    if not groups:
        raise ValueError("対戦組が必要です")
    scores=[[] for _ in range(3)]
    finals=[[] for _ in range(3)]
    cuts=[0,0,0]
    w=1/(len(groups)*2)
    for x in groups.values():
        if (x.ndim!=2 or x.shape[1]<6 or len(np.unique(x[:,0]))!=1 or
                not np.isin(x[:,1],range(3)).all() or not np.isin(x[:,2],[0,1]).all()
                or not np.isin(x[:,4],range(1,10)).all()):
            raise ValueError("開始、席、案または理由")
        done=x[:,4]!=9
        if not (np.isin(x[done,3],(-1,0,1)).all() and np.isin(x[done,5],range(3)).all()):
            raise ValueError("実得点と決着が必要です")
        for m in range(3):
            for seat in (0,1):
                u=x[(x[:,1]==m)&(x[:,2]==seat)]
                if 6*len(u)!=len(x):
                    raise ValueError("席または開始が不均等です")
                cut=u[:,4]==9
                low=np.where(cut,0.,(1+u[:,3].astype(float))/2)
                scores[m].append((w,low,low+cut))
                cuts[m]+=int(cut.sum())
                for t in range(3):
                    val=(~cut&(u[:,5]==t)).astype(float)
                    finals[t].append((w/3,val,val+cut))
    first=[ends(a) for a in scores]
    diff=[dict(a=a,b=b,**ends(scores[a]+[(-w,l,r) for w,l,r in scores[b]])) for a,b in PAIRS]
    final=[ends(a) for a in finals]
    check={}
    for key,l,r in (("extreme","worst","best"),("normal","lo","hi"),("bounded","bounded_lo","bounded_hi")):
        band=min(min(e[l]-FIRST_MIN,FIRST_MAX-e[r]) for e in first)
        gap=GAP-max(max(abs(e[l]),abs(e[r])) for e in diff)
        last=min(e[l] for e in final)-FINAL_MIN
        check[key]=dict(slack=[band,gap,last],passed=bool(min(band,gap,last)>=-1e-12
                                                   if key=="extreme" else min(band,gap,last)>1e-12))
    return dict(cut=cuts,first=first,diff=diff,final=final,check=check)


def validate(env,data,k,n):
    """同じ案内で開始や組をまたいで乱数の初期値を使い回していないかを調べる。"""
    if n<4 or n%2 or k<1 or set(env)!=set(data):
        raise ValueError("対局数または組")
    residues=set()
    config=None
    for key,e in env.items():
        cfg=e["settings"]
        if cfg.get("matrix") or cfg.get("strategy"):
            raise ValueError("作戦の比較は専用集計で")
        settings={p:v for p,v in cfg.items() if p not in ("nets","checksums")}
        if config is not None and settings!=config:
            raise ValueError("共通の探索条件が必要です")
        config=settings
        x=data[key]
        if len(x)!=3*n*k:
            raise ValueError("未完成の組")
        j=0
        for seed,count in e["blocks"]:
            if seed<=0 or count%2 or count<=0 or seed%0x1234567 in residues:
                raise ValueError("初期値の系列が重複するおそれ")
            if seed+0x1234567*count*k*3>=2**64:
                raise ValueError("乱数の折返し")
            residues.add(seed%0x1234567)
            i=np.arange(3*count*k)
            a=x[j:j+len(i)]
            if (len(a)!=len(i) or not np.array_equal(a[:,25],i+1)
                    or not np.array_equal(a[:,0],i%k)
                    or not np.array_equal(a[:,1],(i//k)%3)
                    or not np.array_equal(a[:,2],(i//(3*k))%2)):
                raise ValueError("対局番号と割当の不一致")
            j+=len(i)
        if j!=len(x):
            raise ValueError("対局の欠落")


def analyze(tag,n,groups,keys):
    plan,env,data=read(tag)
    if sorted(groups)!=sorted(data):
        raise ValueError("未完成または余分な組")
    validate(env,data,len(plan),n)
    selected=keys or list(plan)
    rows={}
    for name in selected:
        i=list(plan).index(name)
        v={g:a[a[:,0]==i] for g,a in data.items()}
        main=gates(np.vstack(list(v.values())),C)
        item=contrast(v)
        split={g:contrast({g:a}) for g,a in v.items()}
        rows[name]=dict(observed=main,pooled=item,by_group=split)
        marks=['+'.join(k for k,r in line["check"].items() if r["passed"]) or '-'
               for line in [item,*split.values()]]
        print(name,"cut",sum(item["cut"]),"gap",round(100*main["gap"],2),*marks)
    return dict(tag=tag,n=n,groups=env,plans=plan,rows=rows)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("n",type=int)
    p.add_argument("groups")
    p.add_argument("--keys",nargs="+")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if Path(o.tag).name!=o.tag:
        raise ValueError(o.tag)
    out=analyze(o.tag,o.n,o.groups.split(","),o.keys)
    if o.report:
        folder=STORE.parents[1]/"reports"/"frontier-next"
        folder.mkdir(parents=True,exist_ok=True)
        (folder/f"precision-{o.tag}.json").write_text(json.dumps(out,allow_nan=False,ensure_ascii=False),encoding="utf-8")


if __name__=="__main__":
    main()
