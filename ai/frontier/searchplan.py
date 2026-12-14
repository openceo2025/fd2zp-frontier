"""次に対局する案を選ぶ実験計画。予測値を正式な成績として扱わない。"""
import os
os.environ["OPENBLAS_NUM_THREADS"]="2"
import argparse
from collections import defaultdict
import itertools
import json
import numpy as np

from .core import ROOT
from .contrast import read
from .selection import load,axes,RANKED
from .design import V13,V12,plan

KEYS=("hold1","hold2","crown","nocheck","heirs","spark","safe","komi","response")


def key(rule):
    return tuple(rule.get(k,0) for k in KEYS)


def eligible(r):
    return (r.get("crown",0)>0 and not r.get("limit2") and not r.get("limit1") and
            r["changes"]==2 and r["right1"]==2 and r["right2"]==3 and r["order"]==1 and
            not any(r.get(x) for x in ("again","free2","kingback","revkomi","komi_to","cdraw")) and
            r.get("response",0) in (0,1,2) and (not r.get("response") or r.get("spark",0)>0) and
            not r.get("spark",0)<0 and r["safe"]>1 and r["kingp"]==8 and r["kpass"]==1)


def features(raw,m):
    """規則上の無関係な軸を取り除く。変更順はチェスから囲碁へ、次にリバーシ。"""
    a,h,c,n,b,f,s,k,r=raw.T
    a=np.maximum(1,a)
    h=h+(h%2==0)
    if m==2:
        # リバーシ開始で継承免除がなければ、先に解禁しても各色の必要枚数が揃わない。
        a=np.where((b==0)&(c>0)&(a<=2*c-4),1,a)
    f=np.where((h>1)|(a>1),f,0)
    g=[a/6,(a==1)*1.3,((a%2)*(a>1))*.9,h/4,k/2,
       ((a>1)&(f>0))*.8,((h>1)&(f>0))*.8,
       ((f>0)&(r!=1))*.9,((f>0)&(r!=0))*.9]
    if m!=2:
        g.extend([s/1.7])
    if m!=0:
        rev=(a>1) if m==2 else (h>1) if m==1 else ((a>1)|(h>1))
        g.extend([c/2.5,n*.9,b*.8,rev*(f>0)*(f-3)/1.5])
    return np.array(g).T


def kernel(x,y):
    dist=np.maximum((x*x).sum(axis=1)[:,None]+(y*y).sum(axis=1)[None,:]-2*x@y.T,0)
    return .12+.55*np.exp(-.5*dist)+.33*np.exp(-.075*dist)


def left_out(x,projection,weights):
    """同じ特徴に写った条件を全てまとめて除外した誤差。定数項も再推定する。"""
    groups,at=np.unique(x,axis=0,return_inverse=True)
    if len(groups)<2:
        return 1,None
    errors=np.empty_like(weights)
    for g in range(len(groups)):
        keep=np.flatnonzero(at==g)
        errors[keep]=np.linalg.solve(projection[np.ix_(keep,keep)],weights[keep])
    return len(groups),np.sqrt(np.mean(errors**2,axis=0)).tolist()


def estimate(raw,y,candidates,m,sigma,noise):
    """正規化したカーネルリッジ回帰。予測の荒さを調べるため1点ずつ外した誤差も出す。"""
    X=features(raw,m)
    a=kernel(X,X)+np.diag((noise/sigma)**2+.02)
    inv=np.linalg.solve(a,np.eye(len(y)))
    # 常数項も各回学び直す形の一つ抜き誤差。外した応答を平均値に混ぜない。
    z=inv.sum(1)
    projection=inv-np.outer(z,z)/z.sum()
    avg=z@y/z.sum()
    weights=projection@y
    loo=np.sqrt(np.mean((weights/np.diag(projection)[:,None])**2,axis=0))
    groups,group_loss=left_out(X,projection,weights)
    base=np.std(y,axis=0)
    blocks=[]
    for j in range(0,len(candidates),2048):
        z=features(candidates[j:j+2048],m)
        xy=kernel(z,X)
        pred=xy@weights+avg
        support=np.sqrt(np.maximum(0,1-(xy*(xy@inv)).sum(axis=1)+(1-xy@inv.sum(1))**2/inv.sum()))
        blocks.append(np.c_[pred,support*sigma])
    return np.vstack(blocks),dict(leave_one_out=loo.tolist(),spread=base.tolist(),
                                  distinct=groups,leave_equivalent_out=group_loss)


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
                if all(features_[k] is not None for k in RANKED):
                    feelings[config].append([features_[k] for k in RANKED])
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


def candidate_pool(args,env):
    """全直積を作らず添字をサンプリング。コミとR入口が従来通りの近傍も残す。"""
    triggers=[(0,0)]+list(itertools.product([2,3,4],range(3 if args.reply else 1)))
    rng=np.random.default_rng(args.seed)
    pool={}
    def include(r):
        if not all(r in conf for conf in env.values()):
            pool[r]=None
    def pick(base,n):
        values=([0,*range(6,26)],range(9,30,2),range(7,16),range(2),range(2),triggers,
                [6] if base else range(4,9),[2.5] if base else [.5,1.5,2.5,3.5,4.5,5.5])
        shape=list(map(len,values))
        count=int(np.prod(shape))
        ids=np.arange(count) if count<=n else rng.choice(count,n,replace=False)
        for idx in zip(*np.unravel_index(ids,shape)):
            a,h,c,n,b,(f,d),s,k=(v[i] for v,i in zip(values,idx))
            include((a,h,c,n,b,f,s,k,d))
    pick(True,16000 if args.broad else 52000)
    if args.broad:
        pick(False,52000)
        # 過去の候補で1点だけ変えた近傍。元の母集団を水増しはしない。
        for r in sorted(set().union(*(v.keys() for v in env.values()))):
            for f,d in triggers:
                include((*r[:5],f,r[6],r[7],d))
            for s,k in itertools.product(range(4,9),[.5,1.5,2.5,3.5,4.5,5.5]):
                include((*r[:6],s,k,r[8]))
    return list(pool)


def explore(args):
    env,feelings=samples(args.tags)
    env={k:v for k,v in env.items() if len(v)>=15}
    pool=candidate_pool(args,env)
    if not env or len(feelings)<10 or len(pool)<args.n:
        raise ValueError("学習条件・候補が不足しています")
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
    if args.reply:
        order.extend(ranking[(candidates[ranking,8]==d)&(candidates[ranking,5]==s)] for d in [1,2] for s in [2,3,4])
    order.extend([ranking[candidates[ranking,0]==0],ranking[candidates[ranking,1]<=15]])
    def spread(i):
        a,h,c,n,b,f,s,k,d=pool[i]
        return (a//4,a%2,h//4,n,b,f,d)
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
    path.parent.mkdir(parents=True,exist_ok=True)
    content=json.dumps(dict(settings=vars(args),pool=len(pool),models=details,axes=RANKED,proxy_fit=diagnostic,forecast=report),
                       allow_nan=False,indent=2)
    if path.exists() and path.read_text(encoding="utf8")!=content:
        raise ValueError("既存の予測を上書きできません")
    if not path.exists():
        path.write_text(content,encoding="utf8")
    print("対局前の予測。観測済み条件", {k:len(v) for k,v in env.items()},"選定数",len(selected),
          "予測値の最大超過ptの最小値",round(float(risk.min()*100),2))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("name")
    p.add_argument("tags",nargs="+")
    p.add_argument("--broad",action="store_true")
    p.add_argument("--reply",action="store_true")
    p.add_argument("--n",type=int,default=51)
    p.add_argument("--seed",type=int,default=192142)
    explore(p.parse_args())


if __name__=="__main__":
    main()
