"""次に対局する案を選ぶ実験計画。予測値を正式な成績として扱わない。"""
import os
os.environ["OPENBLAS_NUM_THREADS"]="2"
import argparse
from collections import defaultdict
import itertools
import json
from pathlib import Path
import numpy as np

from .core import ROOT
from .contrast import read
from .selection import load,axes
from .design import V13,V12,plan

KEYS=("hold1","hold2","crown","nocheck","heirs","spark","safe","komi")


def key(rule):
    return tuple(rule.get(k,0) for k in KEYS)


def eligible(r):
    return (r.get("crown",0)>0 and not r.get("limit2") and not r.get("limit1") and
            r["changes"]==2 and r["right1"]==2 and r["right2"]==3 and r["order"]==1 and
            not any(r.get(x) for x in ("again","free2","kingback","revkomi","komi_to","cdraw","response")) and
            not r.get("spark",0)<0 and r["safe"]>1 and r["kingp"]==8 and r["kpass"]==1)


def features(raw,m):
    """規則上の無関係な軸を取り除く。変更順はチェスから囲碁へ、次にリバーシ。"""
    a,h,c,n,b,f,s,k=raw.T
    g=[a/6,(a==0)*1.3,(a%2)*.9,h/4,k/2,(f>0)*.9,((a>0)&(f>0))*.8]
    if m!=2:
        g.extend([s/1.7])
    if m!=0:
        g.extend([c/2.5,n*.9,b*.8,(f>0)*(f-3)/1.5])
    return np.array(g).T


def kernel(x,y):
    dist=np.maximum((x*x).sum(axis=1)[:,None]+(y*y).sum(axis=1)[None,:]-2*x@y.T,0)
    return .12+.55*np.exp(-.5*dist)+.33*np.exp(-.075*dist)


def estimate(raw,y,candidates,m,sigma,noise):
    """正規化したカーネルリッジ回帰。予測の荒さを調べるため1点ずつ外した誤差も出す。"""
    X=features(raw,m)
    a=kernel(X,X)+np.diag((noise/sigma)**2+.02)
    inv=np.linalg.solve(a,np.eye(len(y)))
    weights=inv@(y-y.mean(axis=0))
    loo=np.sqrt(np.mean((weights/np.diag(inv)[:,None])**2,axis=0))
    base=np.std(y,axis=0)
    blocks=[]
    for j in range(0,len(candidates),2048):
        z=features(candidates[j:j+2048],m)
        xy=kernel(z,X)
        pred=xy@weights+y.mean(axis=0)
        support=np.sqrt(np.maximum(0,1-(xy*(xy@inv)).sum(axis=1)))
        blocks.append(np.c_[pred,support*sigma])
    return np.vstack(blocks),dict(leave_one_out=loo.tolist(),spread=base.tolist())


def samples(tags):
    env=defaultdict(lambda:defaultdict(list))
    feelings=defaultdict(list)
    for tag in tags:
        rules,settings,by_group=read(tag)
        card,access=load(tag,2)
        for i,(name,rule) in enumerate(rules.items()):
            if not eligible(rule):
                continue
            config=key(rule)
            if name in card and name in access:
                features_=axes(card[name],access[name])
                if not None in features_.values():
                    feelings[config].append(list(features_.values()))
            for group,z in by_group.items():
                spec=settings[group]["settings"]
                if len(spec["nets"])!=1 or spec.get("strategy") or spec.get("matrix") or not spec["pro"] or any(sum(spec["focus"],[])):
                    continue
                keep=(z[:,0]==i)&(z[:,4]!=9)
                if np.any(keep):
                    env[spec["nets"][0]][config].append(z[keep][:,[1,3,5]])
    return env,feelings


def signals(conf,candidates):
    x=np.array(list(conf),float)
    y=[]
    count=[]
    for games in conf.values():
        a=np.concatenate(games)
        count.append(min((a[:,0]==i).sum() for i in range(3)))
        score=[.5+.5*a[a[:,0]==i,1].mean() for i in range(3)]
        last=[(a[:,2]==i).mean() for i in range(3)]
        y.append(score+last)
    y=np.array(y)
    if min(count)<8:
        raise ValueError("開始別対局数が不足しています")
    errors=[]
    estimates=[]
    stderr=[]
    for m,sl in enumerate((slice(0,1),slice(1,2),slice(2,3),slice(3,6))):
        v,err=estimate(x,y[:,sl],candidates,m,.15 if m<3 else .12,.5/np.sqrt(np.array(count)*(1 if m<3 else 3)))
        estimates.append(v[:,:-1])
        stderr.append(v[:,-1])
        errors.append(err)
    return np.hstack(estimates),np.array(stderr).T,errors


def explore(args):
    env,feelings=samples(args.tags)
    env={k:v for k,v in env.items() if len(v)>=15}
    choices=itertools.product([0,*range(6,26)],range(15,28,2),range(8,15),range(2),range(2),[0,2,3,4],
                               [6] if not args.broad else [4,5,6,7,8],[2.5] if not args.broad else [.5,1.5,2.5,3.5,4.5])
    pool=[r for r in choices if not all(r in conf for conf in env.values())]
    if not env or len(feelings)<10 or len(pool)<args.n:
        raise ValueError("学習条件・候補が不足しています")
    if len(pool)>60000:
        # 事前固定した乱数で調べる近傍を絞る。メモリー消費を上限内に保つ。
        ids=np.random.default_rng(args.seed).choice(len(pool),60000,replace=False)
        pool=[pool[i] for i in ids]
    candidates=np.array(pool,dtype=float)
    pred,support,details={},{},{}
    for name,conf in env.items():
        p,err,info=signals(conf,candidates)
        pred[name]=p
        support[name]=err
        details[name]=dict(arms=len(conf),fit=info)
    values=np.stack(list(pred.values()))
    bounds=np.stack(list(support.values()))
    first=values[:,:,:3]
    worst=np.maximum.reduce([np.max(abs(first-.5),axis=2)-.03,np.ptp(first,axis=2)-.03,.2-np.min(values[:,:,3:],axis=2)])
    risk=worst.max(axis=0)
    # 学習例から遠い未知の設定が、単に平均へ戻る性質で選ばれるのを抑える。
    conservative=risk+.4*bounds.max(axis=(0,2))
    Y=np.array([np.mean(rows,axis=0) for rows in feelings.values()])
    feel,diagnostic=estimate(np.array(list(feelings),float),Y,candidates,3,.15,np.full(len(Y),.05))
    ranking=np.argsort(conservative,kind="stable")
    near=ranking[conservative[ranking]<=conservative[ranking[0]]+.025]
    if len(near)<args.n:
        near=ranking[:args.n*3]
    # 1. 安定した均衡、2. 各体験軸で良い側の案、3. 機構の違う案、を回す。
    # 体験の予測を足し合わせた得点で合格にしたり、実測した値と混ぜたりしない。
    order=[ranking]
    for j in range(Y.shape[1]):
        order.append(near[np.argsort(feel[near,j],kind="stable")])
    order.extend([ranking[(candidates[ranking,5]==s)&(candidates[ranking,4]==b)] for s in [0,2,3,4] for b in [0,1]])
    def spread(i):
        a,h,c,n,b,f,s,k=pool[i]
        return (a//4,a%2,h//4,n,b,f)
    seen=set()
    selected=[]
    for r in range(args.n):
        for rank in order:
            if len(selected)>=args.n:
                break
            j=next((i for i in rank[:500] if spread(i) not in seen),None)
            if j is not None:
                selected.append(j)
                seen.add(spread(j))
        if len(selected)>=args.n:
            break
    for j in ranking:
        if len(selected)>=args.n:
            break
        if j not in selected:
            selected.append(j)
    trials={"v13":V13,"v12":V12,"wave":dict(V13,limit2=0,crown=13,hold2=23)}
    report={}
    for j in selected:
        name="p"+str(len(report)+1).zfill(3)
        trials[name]=dict(V13,limit2=0,**dict(zip(KEYS,pool[j])))
        report[name]=dict(worst=float(risk[j]),support_cost=float(conservative[j]),
                          estimates={k:v[j].tolist() for k,v in pred.items()},proxies=feel[j,:-1].tolist())
    plan(args.name,trials)
    path=ROOT/"data"/"insight"/f"forecast-{args.name}.json"
    path.write_text(json.dumps(dict(settings=vars(args),models=details,proxy_fit=diagnostic,forecast=report),
                                allow_nan=False,indent=2),encoding="utf8")
    print("対局前の予測。観測済み条件", {k:len(v) for k,v in env.items()},"選定数",len(selected),
          "予測値の最大超過ptの最小値",round(float(risk.min()*100),2))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("name")
    p.add_argument("tags",nargs="+")
    p.add_argument("--broad",action="store_true")
    p.add_argument("--n",type=int,default=51)
    p.add_argument("--seed",type=int,default=192142)
    explore(p.parse_args())


if __name__=="__main__":
    main()
