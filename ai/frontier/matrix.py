"""自己対局方策に宣言の習慣を重ね、先手・後手ごとに手持ちの作戦での対策を測る。
行は先手、列は後手、要素は先手の実得点。有限個の方策の表を解く。ゲーム全体の解ではない。
"""
from functools import lru_cache
from itertools import combinations
import argparse
import json

import numpy as np

from .balance import moments
from .contrast import read,ROOT

NAMES=["通常","最初の機会","初回を見送る","31手まで待つ","任意の変更はしない",
       "隣接Kを狙う","変更できる着手から即座に使う","期限を避ける","2手比較","3手比較","5手比較"]


@lru_cache(maxsize=None)
def subsets(n,k):
    return np.asarray(list(combinations(range(n),k)),int)


def solve_row(m):
    """先手の最大保証得点。混合戦略を未知数にした線形計画の頂点を列挙する。
    支持する行がk本なら、その頂点では少なくともk本の列に対する制約が等号になる。
    等号を作った部分行列だけでは決めず、必ず全ての列を検査する。
    """
    rows,cols=m.shape
    if min(rows,cols)<1 or max(rows,cols)>8 or not np.all(np.isfinite(m)):
        raise ValueError("作戦は1〜8種。未測定のマスは解けません")
    lo=m.min(1).max()
    hi=m.max(0).min()
    strategy=np.eye(rows)[int(m.min(1).argmax())]
    for k in range(2,min(rows,cols)+1):
        if hi-lo<1e-12:
            break
        sr,sc=subsets(rows,k),subsets(cols,k)
        i=np.repeat(sr,len(sc),axis=0)
        j=np.tile(sc,(len(sr),1))
        a=np.ones((len(i),k+1,k+1))
        a[:,:k,:k]=m[i[:,None,:],j[:,:,None]]
        a[:,:k,k]=-1
        a[:,k,k]=0
        ok=np.abs(np.linalg.det(a))>1e-14
        if not ok.any():
            continue
        rhs=np.zeros((ok.sum(),k+1,1))
        rhs[:,k,0]=1
        v=np.linalg.solve(a[ok],rhs)[:,:,0]
        good=(v[:,k]>lo)&(v[:,:k].min(axis=1)>-1e-9)
        if not good.any():
            continue
        w=np.clip(v[good,:k],0,1)
        w=w/w.sum(axis=1,keepdims=True)
        mix=np.zeros((len(w),rows))
        mix[np.arange(len(w))[:,None],i[ok][good]]=w
        minima=(mix@m).min(axis=1)
        pos=int(minima.argmax())
        if minima[pos]>lo+1e-12:
            lo=minima[pos]
            strategy=mix[pos]
    return strategy,float(lo)


def solve(m):
    m=np.asarray(m,dtype=float)
    p,floor=solve_row(m)
    q,second=solve_row(1-m.T)
    upper=1-second
    if abs(floor-upper)>1.e-8:
        raise RuntimeError((floor,upper))
    return p,q,float(p@m@q)


def detail(z,policies):
    """1つの開始で比較。1行は同じ開幕乱数を共有する全組み合わせ。"""
    if len(z)<4 or z.ndim!=3 or z.shape[1:]!=(len(policies),)*2:
        raise ValueError("対応する試行が不足")
    ref=policies.index(0)
    p,q,value=solve(z.mean(axis=0))
    overall=z[:,ref,ref]
    pay=z.mean(axis=0)
    # 方策を選んだときとその成績を測るときで同じ局を使わない。
    # 選び直しに伴う推定の幅とは分け、各分割の得点をそのまま出す。
    sample=np.arange(len(z))%4
    held=np.empty((len(z),3))
    folds=[]
    for i in range(4):
        mask=sample==i
        train=z[~mask].mean(axis=0)
        first,second,v=solve(train)
        a=int(train[:,ref].argmax())
        b=int(train[ref,:].argmin())
        test=z[mask]
        held[mask,0]=first@test@second
        held[mask,1]=test[:,a,ref]-overall[mask]
        held[mask,2]=overall[mask]-test[:,ref,b]
        folds.append(dict(n=int(mask.sum()),best_first=policies[a],best_second=policies[b],
                          training=v,test=held[mask].mean(0).tolist()))
    entry=[]
    for k,t in enumerate(policies):
        # 両側の立場で、相手の方針を同じにしたときの「通常」との差。
        gains=z[:,k,:]-z[:,ref,:]
        other=z[:,:,ref]-z[:,:,k]
        entry.append(dict(id=t,name=NAMES[t],as_first=moments(gains[:,ref]),as_second=moments(other[:,ref]),
                          as_either=moments((gains[:,ref]+other[:,ref])*.5),
                          first_vs_each=gains.mean(axis=0).tolist(),second_vs_each=other.mean(axis=0).tolist(),
                          first_floor=float(pay[k].min()),second_floor=float(1-pay[:,k].max()),
                          first_mix=float(p[k]),second_mix=float(q[k])))
    return dict(n=len(z),fixed=moments(overall),payoffs=pay.tolist(),restricted=value,options=entry,
                out_of_fold=dict(versus_mix=float(held[:,0].mean()),reply_first=float(held[:,1].mean()),
                                 reply_second=float(held[:,2].mean()),folds=folds))


def analyze(tag):
    plans,env,games=read(tag)
    groups={}
    for g,source in games.items():
        matrix=env[g]["settings"].get("matrix",[])
        if not matrix:
            raise ValueError("--policies で両者の作戦を指定した対局が必要です")
        policies=list(dict.fromkeys(x[0] for x in matrix))
        if 0 not in policies:
            raise ValueError("比較用に無指定の0を含めてください")
        order=[p.rsplit("@",1)[0] for p in plans]
        variants=list(dict.fromkeys(order))
        if list(plans)!=[f"{v}@{a}_{b}" for v in variants for a in policies for b in policies]:
            raise ValueError("組が揃っていません")
        if matrix!=[[a,b] for _ in variants for a in policies for b in policies]:
            raise ValueError("作戦の対応が異なります")
        n=len(policies)
        x=source.reshape(-1,3,len(plans),source.shape[1])
        if (not (x[:,:,:,0]==np.arange(len(plans))).all() or
            not (x[:,:,:,1]==np.arange(3)[None,:,None]).all() or
            not (x[:,:,:,2]==(np.arange(len(x))%2)[:,None,None]).all()):
            raise ValueError("対局順または席が不一致")
        z=x.reshape(len(x),3,len(variants),n,n,x.shape[-1])
        complete=(z[:,:,:,:,:,4]!=9).all(axis=(2,3,4))
        groups[g]={}
        for j,v in enumerate(variants):
            branches=[detail((1+z[complete[:,m],m,j,:,:,3].astype(float))*.5,policies) for m in range(3)]
            groups[g][v]=dict(removed=(~complete).sum(axis=0).tolist(),modes=branches,strategies=policies,
                               first=[r["fixed"]["value"] for r in branches],
                               restricted=[r["restricted"] for r in branches],
                               held=[r["out_of_fold"]["versus_mix"] for r in branches])
    return dict(source=tag,order=["chess","go","reversi"],settings=env,groups=groups,
                observations={k:len(v) for k,v in games.items()},rules=plans)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("name")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    d=analyze(o.name)
    for g,variants in d["groups"].items():
        for k,item in variants.items():
            pct=lambda arr:np.round(np.array(arr)*100,2).tolist()
            print(g,k,"除外",item["removed"],*(pct(item[x]) for x in ("first","restricted","held")))
            for i,t in enumerate(item["strategies"]):
                if t:
                    print(" ",NAMES[t],pct([m["options"][i]["as_either"]["value"] for m in item["modes"]]))
    file="matrix-"+o.name+".json"
    if o.report:
        from .evidence import store
        store(file[:-5],d)
    else:
        (ROOT/"data"/"insight"/file).write_text(json.dumps(d,ensure_ascii=False,allow_nan=False,indent=2),encoding="utf8")

if __name__=="__main__":
    main()
