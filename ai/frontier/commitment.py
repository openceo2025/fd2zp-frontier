"""同じ手で宣言だけを入れ替える。着手を選び直せる比較との差を対で測る。"""
import argparse
import json
import os
from pathlib import Path

import numpy as np

from .arena import VERSIONS, pack, prepare, read, save, sha, verify
from .balance import clustered_moments
from .core import KEEP, ROOT, TO, lib, rules
from .evidence import files, store
from .initiative import BASE, I
from .measure import C
from .net import fast, load as weights
from .play import Runner
from .precompare import load
from .train import check_stop, low_priority

FOLDER=ROOT/"data"/"commitment"


def actions(a,b,n):
    """aで切る・aで待つ・bで待つ・bで切る。盤上の手は同じでも宣言は別手。"""
    if (len(a)<=n+1 or len(b)<=n or not np.array_equal(a[:n],b[:n])
            or a[n]>=KEEP or b[n]>=KEEP or not TO<=a[n+1]<TO+3):
        raise ValueError("宣言と温存は同じ局面から")
    if len(b)>n+1 and b[n+1]>=TO:
        raise ValueError("温存側も宣言")
    offered=len(b)>n+1 and b[n+1]==KEEP
    if a[n]==b[n] and not offered:
        raise ValueError("同じ手の宣言条件が異なる")
    return (a[:n+2],np.append(a[:n+1],np.uint16(KEEP)),b[:n+1+int(offered)],
            np.append(b[:n+1],a[n+1]) if offered else None)


def design(cfg,old,lines,e):
    params=rules(**cfg["rule"])
    params[23]=VERSIONS[cfg["features"]]
    jobs,paths,salts=[],[],[]
    # -1 はbで宣言不能。-2 はbで終局済み。
    branch=np.full((len(e),4),-1,np.int32)
    for j,v in enumerate(e):
        n=int(v[I["token"]])
        start=int(v[I["start"]])
        first=int(int(v[I["side"]])==int(start!=0))
        a,b=lines[4*j:4*j+2]
        seen={}
        for choice,path in enumerate(actions(a,b,n)):
            if path is None:
                continue
            if choice==2 and len(path)==len(b):
                verify(cfg["rule"],old[4*j+1],b)
                branch[j,choice]=-2
                continue
            key=path.tobytes()
            if key not in seen:
                k=len(jobs)
                seen[key]=k
                jobs.append((params,k,start,first))
                paths.append(path)
                salts.append(int(cfg["offset"])+j+1)
            branch[j,choice]=seen[key]
    return jobs,paths,salts,branch


def run(cfg,nets,jobs,paths,salts):
    size=len(jobs)
    if cfg["cpu"]:
        from .cpuarena import CpuRunner
        r=CpuRunner(min(192,size),cfg["cpu"],cfg["seed"])
    else:
        r=Runner(2*min(1536,max(96,(size+1)//2)),2,int(os.getenv("FRONTIER_THREADS",12)),cfg["seed"])
    lib.fr_research(r.h,cfg["seed"])
    r.config(sims=cfg["sims"],noise_plies=0,noise=0,nets=(0,0),keep=1,max_ply=0)
    r.jobs(jobs,loop=False)
    r.prefixes(paths,salts,[-1]*size)
    x=r.run_all(nets,log=120)
    order=x[:,C["job"]].argsort()
    x=x[order]
    x[:,C["judged"]]=np.nan
    lines=[r.line(int(j)) for j in order]
    return dict(x=x,evals=r.evals,**pack(lines))


def inspect(x,lines,jobs,paths,params,replay):
    if len(x)!=len(jobs) or not np.array_equal(x[:,C["job"]],np.arange(len(jobs))):
        raise ValueError("識別子の欠落・重複")
    for (ru,i,start,first),path,line,row in zip(jobs,paths,lines,x,strict=True):
        if (int(row[C["start"]])!=start or row[C["a_first"]]!=first or
                not np.array_equal(path,line[:len(path)])):
            raise ValueError(("再開局面と手番が不一致",i))
        if replay:
            verify(params,row,line)
    y=np.where(x[:,C["a_first"]],x[:,C["result"]],-x[:,C["result"]])
    return np.where(x[:,C["reason"]]==9,np.nan,(y.astype(float)+1)/2)


def follow(meta,cpu,read_only,replay):
    spec=meta["config"]
    if spec["teachers"] or spec["deadline"] or spec["opponent"] or spec["scan"]:
        raise ValueError("単独モデル同士の任意変更のみ")
    tag=meta["tag"]
    folder=FOLDER/(tag+(f"-cpu{cpu}" if cpu else ""))
    nets=None
    values=[]
    indices=[]
    total=cut=0
    for i,src in enumerate(sorted((BASE/tag).glob("*.npz"))):
        check_stop()
        orig,old,lines=read(src)
        with np.load(src) as a:
            e=a["events"]
        info=meta["files"][i]
        if src.name!=info["file"] or sha(src)!=info["sha256"]:
            raise ValueError("出発の棋譜が取得後に変わりました")
        cfg=dict(version=1,parent=info,seed=spec["seed"],sims=spec["sims"],cpu=cpu,net=spec["net"],
                 checks=spec["checkpoints"],features=spec["features"],dll=Path(lib._name).name)
        dest=folder/src.name
        jobs,paths,salts,pick=design(orig,old,lines,e)
        if not dest.exists() and not read_only:
            if nets is None:
                file=ROOT/"models"/(spec["net"]+".pt")
                if [sha(file)]!=cfg["checks"]:
                    raise ValueError("学習済みモデルが変更されています")
                nets=[fast(weights(file,"cpu" if cpu else "cuda")[0],half=not cpu)]
            data=run(cfg,nets,jobs,paths,salts)
            save(dest,cfg=json.dumps(cfg),branch=pick,**data)
        stored,x,moves=read(dest)
        with np.load(dest) as f:
            if cfg!=stored or not np.array_equal(f["branch"],pick):
                raise ValueError("既存の追試条件と違います")
        scores=inspect(x,moves,jobs,paths,spec["rule"],replay)
        total+=len(scores)
        cut+=int(np.isnan(scores).sum())
        y=np.where(pick>=0,scores[pick],np.nan)
        values.append(y)
        indices.append(pick)
        print(tag,dest.name,total,"局",cut,"打切り",flush=True)
    return np.concatenate(values),np.concatenate(indices),dict(games=total,cut=cut,files=files(folder))


def parts(y):
    a,w,b,x=np.moveaxis(y,-1,0)
    return dict(gross=a-b,declare=a-w,move=w-b,at_b=x-b,under_switch=a-x,
                interaction=(a-w)-(x-b))


def cell(x,old,which,history):
    # (場面,系列,選択)。同じ場面に対する2系列を独立な2件と数えない。
    offered=(which[:,:,3]>=0)
    valid=np.isfinite(x[:,:,:3]).all(axis=(1,2))
    common=valid&np.isfinite(old).all(axis=(1,2))
    both=valid&offered.all(1)&np.isfinite(x[:,:,3]).all(1)
    n=len(valid)
    result=dict(n=n,used=int(valid.sum()),omitted=int((~valid).sum()),also_original=int(common.sum()),
                offered=offered.sum(0).tolist(),either=int(offered.any(1).sum()),
                both=int(offered.all(1).sum()),with_x=int(both.sum()),
                end=(which[:,:,2]==-2).sum(0).tolist(),same=(which[:,:,1]==which[:,:,2]).sum(0).tolist())
    if not valid.any():
        return result
    def cm(mask,y):
        return clustered_moments(y[mask].mean(1),history[mask])
    terms=parts(x)
    primary=("gross","declare","move")
    result["primary"]={k:cm(valid,terms[k]) for k in primary}
    result["by_net"]={k:terms[k][valid].mean(0).tolist() for k in primary}
    result["rescue"]=int(((x[:,:,0]==1)&(x[:,:,1]==0)).all(1)[valid].sum())
    if both.any():
        result["both_legal"]={k:cm(both,v) for k,v in terms.items()}
    if common.any():
        result["common"]={k:cm(common,terms[k]) for k in primary}
        a,b=old[:,:,:2].transpose(2,0,1)
        result["common"]["original"]=cm(common,a-b)
        result["common"]["a_equal"]=cm(common,a==x[:,:,0])
        result["common"]["b_equal"]=cm(common,b==x[:,:,2])
        result["common"]["control"]=cm(common,terms["gross"]-(a-b))
    return result

def analyze(tags,cpu,read_only,replay):
    data=[load(tag) for tag in tags]
    meta,e,verified,_=data[0]
    spec=meta["config"]
    def signature(c):
        return {k:v for k,v in c["config"].items() if k not in ("tag","cpu","net","threads","checkpoints")}
    if (any(signature(q)!=signature(meta) or not np.array_equal(e,z) or ids!=verified
            for q,z,ids,_ in data[1:]) or len({tuple(r["config"]["checkpoints"]) for r,*_ in data})!=len(tags)):
        raise ValueError("手順が異なるか同じモデルを重複")
    batches=[follow(q,cpu,read_only,replay) for q,*_ in data]
    x=np.stack([y for y,*_ in batches],1)
    old=np.stack([d[-1] for d in data],1)
    picks=np.stack([idx for _,idx,_ in batches],1)
    x[:,:,2]=np.where(picks[:,:,2]==-2,old[:,:,1],x[:,:,2])
    history=np.array([str(int(m))+"-"+r[3] for m,r in zip(e[:,I["start"]],verified,strict=True)])
    cells={}
    for name in spec["totals"]:
        p,w,t=map(int,name.split("/"))
        mask=(e[:,I["phase"]]==p)&(e[:,I["window"]]==w)&(e[:,I["risk"]]==t)
        def table(m):
            return cell(x[m],old[m],picks[m],history[m])
        q=cells[name]=table(mask)
        q["modes"]=[table(mask&(e[:,I["mode"]]==m)) for m in range(3)]
    return dict(tags=tags,source=[d[0] for d in data],batches=[z[-1] for z in batches],cells=cells)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--report")
    p.add_argument("--cpu",type=int,default=0)
    p.add_argument("--read",action="store_true")
    p.add_argument("--quick",action="store_true")
    o=p.parse_args()
    if not 0<=o.cpu<=4 or (o.quick and o.report):
        p.error("CPUは4スレッドまで。保存には全着手を照合する")
    if o.read:
        low_priority()
    else:
        prepare(o.cpu)
    d=analyze(o.tags,o.cpu,o.read,not o.quick)
    for k,v in d["cells"].items():
        if k[-1]=="0" and v["used"]:
            print(k,v["used"],v["both"],*[round(100*s["value"],2) for s in v["primary"].values()])
    if o.report:
        store("commitment-"+o.report,d)


if __name__=="__main__":
    main()
