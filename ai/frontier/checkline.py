"""白の4手目で王手を保証する方針を作る。2手先の駒の点と長期の勝敗を分けて調べる。"""
import argparse
import ctypes as ct
import hashlib
import json
from pathlib import Path
import numpy as np

from .arena import prepare,read,save,sha,verify
from .core import ROOT,REV,KEEP,TO,lib,rules,ptr,State
from .debut import notation
from .early import source,calculate
from .evidence import store
from .force import proof_library
from .fourth import SPEC
from .measure import C
from .narrow import run_net,verify_policy
from .net import fast,load
from .pressure import WEIGHTS
from .train import check_stop,low_priority

DEST=ROOT/"data"/"checkline"
SEED=631928
NAMES=("A","B","D","F")


def marks(x):
    stamp=hashlib.sha256((sha(ROOT/"proof/checkline.cpp")+source()+str(SPEC)).encode()).hexdigest()
    path=DEST/(stamp[:16]+".npz")
    mask=(x[:,1]==4)&(x[:,2]>=3)&(x[:,3]>0)&(x[:,5]>0)
    ids=np.flatnonzero(mask)
    if not path.exists():
        dll=proof_library("checkline",stamp)
        p,i=ct.c_void_p,ct.c_int
        dll.checkline.argtypes=[p,p,i,p]
        dll.checkline.restype=i
        z=np.zeros((len(x),4),np.int32)
        ru=rules(**SPEC)
        for at in range(0,len(ids),5000):
            check_stop()
            ind=ids[at:at+5000]
            lines=np.ascontiguousarray(x[ind,7:],dtype=np.int32)
            t=np.empty((len(ind),4),np.int32)
            fail=dll.checkline(ptr(ru),ptr(lines),len(lines),ptr(t))
            if fail:raise ValueError(("探索の不一致",fail))
            z[ind]=t
        save(path,z=z,stamp=stamp)
    with np.load(path) as file:
        if str(file["stamp"])!=stamp:raise ValueError("条件違い")
        z=file["z"]
    if not np.array_equal(z[:,3]>0,mask) or not np.array_equal(x[mask,4]>0,z[mask,1]==100):
        raise ValueError("王手と詰みの再現に失敗")
    return stamp,z


def under(x,mask,k=3,opening=1):
    """黒に先に切られる筋を除き、4手目に白の目標を保証できるか。"""
    p,z,amount,legal=x[:,:4].T
    allowed=(amount>=k)&(z>=opening)&(legal>0)
    ok=mask&allowed&(z==4)
    levels=[int(ok.sum())]
    for m in (3,2,1):
        ix=np.flatnonzero(z==m)
        child=p[z==m+1]
        count=np.bincount(child,minlength=len(x))
        wins=np.bincount(p[(z==m+1)&ok],minlength=len(x))
        # m=3,1 は黒が着手済み。ここで先に切れるなら確保ではない。
        if m%2:
            ok[ix]=(wins[ix]>0)&~allowed[ix]
        else:
            ok[ix]=(wins[ix]==count[ix])&(count[ix]>0)
        levels.append(int(ok[ix].sum()))
    return levels[::-1]


def children(x):
    result={}
    for ply in (1,2,3,4):
        indices=np.flatnonzero(x[:,1]==ply)
        p=x[indices,0]
        if ply==1:
            result[-1]=indices
            continue
        keys,offsets=np.unique(p,return_index=True)
        if (np.diff(p)<0).any():raise ValueError("木の順番")
        result.update(zip(keys.tolist(),np.split(indices,offsets[1:]),strict=True))
    return result


def strategy(x,z):
    tree=children(x)
    # 王手がかかるなら、最悪の交換を有利にし、同点なら応手を減らす。
    value=np.where(z[:,3]>0,(102+z[:,1])*1024-z[:,0],0)
    if z[:,0].max()>=1024 or z[:,1].min() < -100:raise ValueError("点数の範囲外")
    picked={}
    for depth in (3,2,1):
        for j in np.flatnonzero(x[:,1]==depth):
            kids=tree[j]
            best=(max if depth%2 else min)(value[kids])
            ties=kids[value[kids]==best]
            move=int(ties[np.argmin(x[ties,7+depth])])
            value[j]=best
            picked[j]=move
    for first in tree[-1]:
        if value[first]<=0:
            raise ValueError("王手を必ずかけられるわけではありません")
    return tree,picked


def make_plan():
    x=calculate(False)
    stamp,z=marks(x)
    tree,picked=strategy(x,z)
    table=[]
    for first in tree[-1]:
        second=picked[first]
        for third in tree[second]:
            node=picked[third]
            line=x[node,7:].tolist()
            state=State(REV,rules(**SPEC))
            prefix=[]
            for ply,m in enumerate(line):
                if m not in state.moves():raise ValueError("置けない")
                state.apply(m)
                if ply<3:
                    prefix.append(m)
                    if state.info()["stage"]==1:
                        if ply!=1 or KEEP not in state.moves():raise ValueError("黒が先に切れる")
                        state.apply(KEEP)
                        prefix.append(KEEP)
            if set(state.moves())!={KEEP,TO}:raise ValueError("白が切れない")
            n,point,safe,check=z[node].tolist()
            if not check or not n:raise ValueError("王手の受け")
            m=line[-1]
            table.append(dict(prefix=prefix,actor=0,start=REV,branches=dict(A=[m,TO],B=[m,KEEP],D=[m],F=[]),
                              moves=[notation([q]) for q in line],replies=n,point=point,safe=safe,
                              otherReplies=len(tree[second])))
    if len(set(t["moves"][0] for t in table))!=24:raise ValueError("初手を網羅していない")
    metrics={}
    for k in (1,2,3,4):
        for opening in (1,2,3,4):
            metrics[f"k{k}a{opening}"]={name:under(x,mask,k,opening) for name,mask in
                                        (("can",x[:,3]>0),("check",x[:,5]>0),("mate",x[:,4]>0))}
    checks={"one":z[:,0]==1,"mate":z[:,1]==100,"uniqueEscape":z[:,2]==1}
    checks.update({f"max{i}":z[:,0]<=i for i in (2,3,4,5,6,7,8,10,12)})
    checks.update({f"material{p}":z[:,1]>=p for p in (-6,-4,-3,-2,-1,0,1,2,3,4,5,6,7,8,9,10)})
    return dict(stamp=stamp,version=SPEC,seed=SEED,metrics=metrics,
                checklines={k:under(x,(z[:,3]>0)&mask) for k,mask in checks.items()},table=table)


def plan(report):
    obj=make_plan()
    if report:store("checkline-plan",obj)
    print("件数",len(obj["table"]),obj["metrics"]["k3a1"])
    print({k:v[0] for k,v in obj["checklines"].items()})
    return obj

def predefined():
    path=ROOT/"reports"/"frontier-next"/"checkline-plan.json"
    doc=json.loads(path.read_text(encoding="utf8"))
    if doc!=make_plan():raise ValueError("選別後の変更。計画を再確認してください")
    return sha(path),doc["table"]


def matches(filehash,records,name,sims,cpu):
    path=ROOT/"models"/(WEIGHTS[name]+".pt")
    cfg=dict(rule=SPEC,plan=filehash,seed=SEED,cpu=cpu,sims=sims,model=name,sha=sha(path),
             dll=Path(lib._name).name,features="cycle-2")
    outcomes=[]
    chose=[]
    model=None
    files={}
    for i in range(0,len(records),48):
        check_stop()
        part=records[i:i+48]
        settings=dict(cfg,offset=i,records=part)
        dest=DEST/f"{name}-{sims}-{i}.npz"
        if not dest.exists():
            if model is None:model=fast(load(path,"cpu")[0],False)
            save(dest,cfg=json.dumps(settings),**run_net(settings,part,model))
        files[dest.name]=sha(dest)
        meta,rows,lines=read(dest)
        if settings!=meta or len(rows)!=4*len(part):raise ValueError("実験条件か件数が違います")
        for j,(r,line) in enumerate(zip(rows,lines,strict=True)):
            obj=part[j//4]
            key=NAMES[j%4]
            if r[C["job"]]!=j or r[C["start"]]!=REV or r[C["a_first"]]:
                raise ValueError("対局の順序")
            verify(SPEC,r,line)
            verify_policy(rules(**SPEC),obj,line,key)
            n=len(obj["prefix"])
            use=len(line)>n+1 and line[n+1]==TO
            if key in ("A","B") and use!=(key=="A"):raise ValueError("宣言の有無")
            chose.append([bool(use),int(line[n])==obj["branches"]["A"][0]])
            outcomes.append(None if r[C["reason"]]==9 else float(.5-.5*r[C["result"]]))
        print(name,sims,i+len(part),len(records),flush=True)
    return dict(meta=cfg,hashes=files,points=np.reshape(outcomes,(-1,4)).tolist(),
                chose=np.reshape(chose,(-1,4,2)).tolist())


def report_outcomes(batches,first):
    raw=np.stack([np.array(v["points"],float) for v in batches],axis=1)
    choices=np.stack([np.array(v["chose"],float) for v in batches],axis=1)
    ok=np.isfinite(raw).all((1,2))
    keys=sorted(set(first))
    groups=[(first==k)&ok for k in keys]
    if not all(g.any() for g in groups):
        raise ValueError("初手別比較が成立しません")
    def equal(y):
        return np.mean([np.mean(y[s],axis=0) for s in groups],axis=0).tolist()
    def detail(ix):
        sub=raw[ix]
        # 黒は白の両系列と同じ3手目で対応する。系列ごとに別の着手を選ばない。
        score=sub[:,:,0].mean(axis=1)
        return dict(n=len(sub),mean=sub.mean(axis=0).tolist(),
                    both_loss=int((sub[:,:,0]==0).all(1).sum()),both_win=int((sub[:,:,0]==1).all(1).sum()),
                    min_white=float(score.min()),worst_id=int(np.flatnonzero(ix)[score.argmin()]))
    detail_by_first={k:detail(g) for k,g in zip(keys,groups,strict=True)}
    a,b,d,f=raw.transpose(2,0,1)
    out=dict(n=len(raw),complete=int(ok.sum()),cut=np.isnan(raw).sum(axis=0).tolist(),
             by_first=detail_by_first,first_equal=equal(raw),cut_given=equal(choices[:,:,2,0]),
             cut_free=equal(choices[:,:,3,0]),move_free=equal(choices[:,:,3,1]),
             same=equal(choices[:,:,3].prod(axis=-1)),over_wait=equal(a-b),over_choice=equal(a-d),
             over_free=equal(a-f),answers=sum(v["both_loss"]>0 for v in detail_by_first.values()))
    if not ok.all():
        out["bounds"]={}
        groups=[first==k for k in keys]
        for key,other in (("over_free",f),("over_wait",b)):
            out["bounds"][key]=[equal(np.nan_to_num(a,nan=i)-np.nan_to_num(other,nan=1-i)) for i in (0.,1.)]
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--cpu",type=int,default=2,choices=[1,2,3,4])
    p.add_argument("--plan",action="store_true")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    if o.plan:
        plan(o.report)
        return
    prepare(o.cpu)
    stamp,records=predefined()
    out=dict(order=NAMES,plan=stamp,series={})
    for sims in (8,64):
        rows=[matches(stamp,records,m,sims,o.cpu) for m in WEIGHTS]
        summary=report_outcomes(rows,np.array([r["moves"][0] for r in records]))
        out["series"][str(sims)]=dict(models=rows,summary=summary)
        print(sims,summary["first_equal"],summary["answers"],flush=True)
    if o.report:store("checkline",out)


if __name__=="__main__":
    main()
