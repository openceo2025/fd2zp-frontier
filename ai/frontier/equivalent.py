"""開始から見て同じ規則の案は、同じ種で何度指しても確認用の新標本に数えない。"""
import argparse
from collections import defaultdict
import json
from pathlib import Path

import numpy as np

from .contrast import STORE,read
from .precision import validate
from .searchplan import eligible
from .balance import point,PAIRS


def effective(p,m):
    """cycle-2 入力を使う正順の候補のみ。戻ってこない種目の入口は不要。"""
    if m not in (0,1,2) or not eligible(p):
        raise ValueError("正順で継承ありの候補が必要")
    a,b=int(p["hold1"]),int(p["hold2"])
    if min(a,b)<0:
        raise ValueError("解禁時期")
    if a==1:
        a=0
    b=b|1 if b>1 else 0
    k=p["crown"] if m!=0 else 0
    n=p["nocheck"] if m!=0 else 0
    nat=p.get("heirs",0) if m!=0 else 0
    if m==2 and not nat and a<=2*k-4:
        a=0
    safe=p["safe"] if m!=2 else 0
    f=p.get("spark",0) if a or b else 0
    if f and not ((m==1 and b) or (m==2 and a)):
        f=1
    r=p.get("response",0) if f else 0
    return (a,b,k,n,nat,f,safe,p["komi"],r)


def classes(plan,m):
    bins=defaultdict(list)
    for key,p in plan.items():
        if eligible(p):
            bins[effective(p,m)].append(key)
    return list(bins.values())


def aligned(tag,n,groups):
    plan,env,data=read(tag)
    if sorted(groups)!=sorted(data):
        raise ValueError("未完または余分な組")
    k=len(plan)
    validate(env,data,k,n)
    if any(e['settings'].get("features")!="cycle-2" or not e["settings"].get("paired_variants")
           for e in env.values()):
        raise ValueError("対応する乱数列と第2世代の入力が必要")
    lines=defaultdict(list)
    for f in sorted((STORE/tag).glob("*.npz")):
        key="-".join(f.stem.split("-")[:2])
        with np.load(f,allow_pickle=False) as z:
            a,idx,moves=z["x"],z["offsets"],z["moves"]
            if len(idx)!=len(a)+1 or idx[0]!=0 or np.any(idx[1:]<=idx[:-1]) or idx[-1]!=len(moves):
                raise ValueError("棋譜欠損")
            lines[key].extend(moves[idx[i]:idx[i+1]].tobytes() for i in np.argsort(a[:,25]))
    for g in data:
        if len(lines[g])!=len(data[g]):
            raise ValueError("棋譜数")
    return plan,data,lines


def divergence(lines):
    """同じ列が分かれる直前の宣言回数と、盤上での手数。"""
    if len(set(lines))<2:
        raise ValueError("同一手順")
    changes=plies=0
    for z in zip(*(np.frombuffer(t,dtype=np.uint16) for t in lines)):
        if min(z)!=max(z):
            break
        if z[0]>=0xc002:
            changes+=1
        if z[0]<=0xc000:
            plies+=1
    return changes,plies


def ranges(lows,highs):
    """開始間に同じ乱数列なし。各開始を別個に最大・最小にする外側の幅。"""
    if len(lows)!=3 or len(highs)!=3 or not all(0<=a<=b<=1 for a,b in zip(lows,highs)):
        raise ValueError("開始得点の幅")
    return [float(max(0,max(lows)-min(highs))),
            float(max(max(highs[i]-lows[j],highs[j]-lows[i]) for i,j in PAIRS))]


def impact(values):
    """values[案,組と局,開始,2列] は得点と打切り。"""
    heard=values[:,:,:,0]
    cut=values[:,:,:,1].astype(bool)
    if np.any(~np.isin(heard[~cut],[0.,.5,1.])):
        raise ValueError("成績")
    if cut.all(axis=1).any():
        raise ValueError("欠測")
    means=np.where(cut,0.,heard).sum(axis=1)/(~cut).sum(axis=1)
    low=np.where(cut,0.,heard).min(axis=0).mean(axis=0)
    high=np.where(cut,1.,heard).max(axis=0).mean(axis=0)
    center=np.where(cut,.5,heard).mean(axis=(0,1))
    return means,low,high,center


def sensitivity(plan,data,indices):
    n=len(plan)
    raw=np.vstack(list(data.values())).reshape(-1,3,n,next(iter(data.values())).shape[1]).transpose(2,0,1,3)
    x=np.stack([.5+.5*raw[:,:,:,3].astype(float),raw[:,:,:,4]==9],axis=3)
    names=list(plan)
    out={}
    for m,bins in enumerate(indices):
        for cluster in bins:
            ids=[names.index(k) for k in cluster]
            means,low,high,center=impact(x[ids])
            for key,v in zip(cluster,means):
                d=out.setdefault(key,dict(first=[],low=[],high=[],center=[],arms=[],cuts=[]))
                d["first"].append(float(v[m]))
                d["low"].append(float(low[m]))
                d["high"].append(float(high[m]))
                d["center"].append(float(center[m]))
                d["arms"].append(len(ids))
                d["cuts"].append(int(x[ids,:,m,1].sum()))
    for row in out.values():
        row["gap_range"]=ranges(row["low"],row["high"])
        row["original"]=point(row["first"])
        row["shared"]=point(row["center"])
    return out


def report(tag,n,groups):
    plan,data,lines=aligned(tag,n,groups)
    k=len(plan)
    names=list(plan)
    metrics=[]
    indices=[classes(plan,m) for m in range(3)]
    for m,bins in enumerate(indices):
        members=[s for s in bins if len(s)>1]
        rows=[]
        for cluster in members:
            for g,x in data.items():
                ii=(m*k+np.array([names.index(key) for key in cluster]))[:,None]+3*k*np.arange(n)
                a=x[ii]
                if not (a[:,:,1]==m).all():
                    raise ValueError("開始不一致")
                q=[(i,len({lines[g][u] for u in col})) for i,col in enumerate(ii.T)]
                miss=[i for i,d in q if d>1]
                change=np.flatnonzero(np.any((a[:,:,3:6]!=a[0,:,3:6])&~np.isnan(a[:,:,3:6]),axis=(0,2)))
                if not set(change)<=set(miss):
                    raise ValueError("同一棋譜で成績が変化")
                stage=[0,0,0]
                outcome=[0,0,0]
                scores=[0,0,0]
                early=[]
                for i in miss:
                    ch,p=divergence([lines[g][j] for j in ii[:,i]])
                    stage[ch]+=1
                    outcome[ch]+=int(i in change)
                    scores[ch]+=int(len(set(np.where(a[:,i,4]==9,9,a[:,i,3])))>1)
                    if ch<2 and len(early)<3:
                        early.append([i+1,ch,p])
                rows.append(dict(group=g,names=cluster,replicas=n*(len(cluster)-1),replica_lines=sum(d-1 for _,d in q),
                                 stage=stage,outcome=outcome,scores=scores,early=early,
                                 line_changes=len(miss),outcome_changes=len(change),example=[i+1 for i in miss[:3]]))
        count=sum(map(len,bins))
        grouped={key:[sum(r[key][z] for r in rows) for z in range(3)] for key in ("stage","outcome","scores")}
        metrics.append(dict(eligible=count,classes=len(bins),all=n*count*len(groups),**grouped,
                            unique_trials=n*len(bins)*len(groups),replicated_groups=len(members)*n*len(groups),
                            line_changes=sum(r["line_changes"] for r in rows),
                            outcome_changes=sum(r["outcome_changes"] for r in rows),
                            additional_lines=sum(r["replica_lines"] for r in rows),rows=rows))
    return dict(tag=tag,n=n,groups=groups,starts=metrics,rows=sensitivity(plan,data,indices))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("n",type=int)
    p.add_argument("groups")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if Path(o.tag).name!=o.tag:
        raise ValueError(o.tag)
    d=report(o.tag,o.n,o.groups.split(","))
    for m,r in enumerate(d["starts"]):
        print(o.tag,m,*[r[k] for k in ("eligible","classes","all","unique_trials","replicated_groups",
                                        "line_changes","outcome_changes","additional_lines","stage","scores")])
    if o.report:
        folder=STORE.parents[1]/"reports"/"frontier-next"
        folder.mkdir(parents=True,exist_ok=True)
        (folder/f"equivalent-{o.tag}.json").write_text(json.dumps(d,allow_nan=False,ensure_ascii=False),encoding="utf-8")


if __name__=="__main__":
    main()
