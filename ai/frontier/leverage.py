"""温存に対する相手の応手を一手だけ残す。以後は両枝で温存者の権利なし。"""
import argparse
import json
import os
from pathlib import Path

import numpy as np

from .arena import STORE, prepare, read, sha, save, pack, VERSIONS
from .balance import clustered_moments
from .branches import BASE, check
from .core import KEEP, ROOT, State, guard, lib, rules
from .evidence import files, store
from .insight import E
from .joker import load
from .measure import C
from .net import fast, load as weights
from .play import Runner
from .threat import reply
from .train import check_stop

FOLDER=ROOT/"data"/"leverage"


def through_reply(line,n):
    """n は見送り直後。相手の着手と宣言を取り出す。"""
    if not n or n>=len(line) or line[n-1]!=KEEP or line[n]>=KEEP:
        raise ValueError("相手の着手を特定できません")
    j=n+1+int(n+1<len(line) and line[n+1]>=KEEP)
    return line[:j]


def replay(rule,v,line,n):
    mode,side=int(v[E["start"]]),int(v[E["side"]])
    s=State(mode,rule)
    for j,m in enumerate(line):
        if m not in s.moves():
            if j>=n:
                return None
            raise ValueError("共通の棋譜が不正")
        s.apply(m)
    info=s.info()
    if info["stage"]==2:
        return .5 if info["winner"]==2 else float(info["winner"]==side)
    if info["stage"]!=0 or info["turn"]!=side or not lib.st_drop(s.h,side):
        raise ValueError("相手の応手後に権利を取り除けません")
    return -1.


def design(rule,events,lines):
    prefixes=[]
    indices=[]
    scores=np.full((len(events),2),np.nan)
    flags=[]
    for i,v in enumerate(events):
        n=int(v[E["token"]])+1
        l,r=[through_reply(line,n) for line in lines[i*3+1:i*3+3]]
        if not np.array_equal(l[:n],r[:n]):
            raise ValueError("見送りまでの手が異なります")
        a,b=reply(l[n:]),reply(r[n:])
        e1,e0=replay(rule,v,l,n),replay(rule,v,r,n)
        if e1 is None:
            raise ValueError("権利がある枝の応手が違法")
        flags.append((e0 is None,not np.array_equal(l,r),a[0]!=b[0],a[1]!=b[1]))
        if e0 is None:
            continue
        for j,(prefix,val) in enumerate(((l,e1),(r,e0))):
            if val<0:
                prefixes.append(prefix)
                indices.append((i,j))
            else:
                scores[i,j]=val
    return scores,np.array(flags,bool),np.asarray(indices,np.int32).reshape(-1,2),prefixes


def run(events,lines,spec,nets):
    rule=rules(**spec["rule"])
    rule[23]=1 if spec["legacy"] else VERSIONS[spec.get("features","cycle-1")]
    scores,flags,ids,prefixes=design(rule,events,lines)
    jobs,salts,drop=[],[],[]
    for k,(i,_) in enumerate(ids):
        side,start=int(events[i,E["side"]]),int(events[i,E["start"]])
        jobs.append((rule,k,start,int(side==int(start!=0))))
        salts.append(i+1)
        drop.append(side)
    size=len(ids)
    if not size:
        return dict(scores=scores,flags=flags,ids=ids,evals=0)
    if spec["cpu"]:
        from .cpuarena import CpuRunner
        r=CpuRunner(min(192,size),spec["cpu"],spec["seed"])
    else:
        r=Runner(2*min(1536,max(96,(size+1)//2)),2,int(os.getenv("FRONTIER_THREADS",12)),spec["seed"])
    lib.fr_research(r.h,spec["seed"])
    r.config(sims=spec["sims"],noise_plies=0,noise=0,nets=(0,len(nets)-1),keep=1,max_ply=0)
    r.jobs(jobs,loop=False)
    r.prefixes(prefixes,salts,drop)
    x=r.run_all(nets,log=150)
    order=x[:,0].argsort()
    x=x[order]
    if not np.array_equal(x[:,0],np.arange(size)):
        raise ValueError("欠測")
    records=[r.line(int(j)) for j in order]
    for k,(i,j) in enumerate(ids):
        n=len(prefixes[k])
        if not np.array_equal(records[k][:n],prefixes[k]) or x[k,C["a_first"]]!=jobs[k][3]:
            raise ValueError("応手または陣営が不一致")
        check(spec["rule"],records[k],x[k],n,drop[k])
        if x[k,C["reason"]]!=9:
            result=x[k,C["result"]]*(1 if jobs[k][3] else -1)
            scores[i,j]=(float(result)+1)/2
    return dict(scores=scores,flags=flags,ids=ids,evals=r.evals,x=x,**pack(records))


def inspect(tag,folder):
    meta,e,old,valid,groups=load(tag)
    batches=[]
    trials=0
    specs=[]
    for path in sorted((BASE/tag).glob("*.npz")):
        with np.load(folder/path.name,allow_pickle=False) as a:
            cfg=json.loads(str(a["cfg"]))
            if sha(path)!=cfg["sha"] or cfg["tag"]!=tag or cfg["offset"]!=sum(len(s) for s,_ in batches):
                raise ValueError("元となる3枝が不一致")
            specs.append(cfg)
            batches.append((a["scores"],a["flags"]))
            trials+=len(a["ids"])
    if len(specs)!=len(list(folder.glob("*.npz"))):
        raise ValueError("分岐ファイルの個数が不正")
    scores,flags=map(np.concatenate,zip(*batches))
    illegal,changed,square,declared=flags.T
    keep=valid&np.isfinite(scores).all(1)&~illegal
    b,c=old[:,1],old[:,2]
    e1,e0=scores.T
    first,later,control=e1-e0,b-e1,e0-c
    if not np.array_equal((first+later+control)[keep],(b-c)[keep]):
        raise ValueError("得点が正しく分けられていません")
    ahead=e[:,E["positional"]]>=.65
    behind=e[:,E["positional"]]<=.35
    squeeze=(e[:,E["hold_good"]]<=1)&(e[:,E["drop_good"]]>=2)
    def summary(mask):
        active=mask&keep
        def cm(x):
            return clustered_moments(x[active],groups[active])
        return dict(n=int(active.sum()),gross=cm(b-c),first=cm(first),later=cm(later),control=cm(control),
                    alternative=cm(changed),visible=cm(square|declared),change=cm(declared),
                    reproduced=cm(control==0),gain=cm(first>0),loss=cm(first<0),
                    squeeze=cm(squeeze),squeeze_and_gain=cm(squeeze&(first>0)))
    def cells(m):
        return {k:summary(m&s) for k,s in (("all",valid),("ahead",ahead),("behind",behind),
                ("even",~ahead&~behind),("same",~changed),("different",changed),("board",square|declared))}
    out=dict(tag=tag,source=meta["source"],spec=specs,files=files(folder),n=len(e),trials=trials,
             illegal=int(illegal.sum()),cuts=int((~illegal&~keep).sum()),total=cells(keep),
             phases=[cells(e[:,E["phase"]]==p) for p in (1,2)])
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--cpu",type=int,default=0)
    p.add_argument("--legacy",action="store_true")
    p.add_argument("--report",action="store_true")
    p.add_argument("--read",action="store_true")
    o=p.parse_args()
    meta,e,*_=load(o.tag)
    if meta["teachers"] or not 0<=o.cpu<=4:
        p.error("分岐はニューラルネットのみ、CPUは4スレッドまで")
    folder=FOLDER/(o.tag+(f"-cpu{o.cpu}" if o.cpu else ""))
    if not o.read:
        prepare(o.cpu)
        paths=[ROOT/"models"/(k+".pt") for k in (meta["net"],meta["opponent"]) if k]
        if [sha(f) for f in paths]!=meta["checkpoints"]:
            raise ValueError("学習器が変更されています")
        nets=[fast(weights(f,"cpu" if o.cpu else "cuda")[0],half=not o.cpu) for f in paths]
        root=STORE/meta["source"]/meta["manifest"][0]["file"]
        if sha(root)!=meta["manifest"][0]["sha256"]:
            raise ValueError("比較元のルールが不明です")
        spec=read(root)[0]["rules"][meta["variant"]]
        for path in sorted((BASE/o.tag).glob("*.npz")):
            check_stop()
            m,y,lines=read(path)
            cfg=dict(tag=o.tag,sha=sha(path),offset=m["offset"],seed=m["seed"],sims=m["sims"],rule=spec,
                     cpu=o.cpu,legacy=o.legacy,dll=Path(lib._name).name,models=meta["checkpoints"])
            if "features" in m:
                cfg["features"]=m["features"]
            dest=folder/path.name
            if dest.exists():
                with np.load(dest,allow_pickle=False) as a:
                    if cfg!=json.loads(str(a["cfg"])):
                        raise ValueError("計測条件が変わりました")
                continue
            data=run(e[m["offset"]:m["offset"]+len(y)//3],lines,cfg,nets)
            save(dest,cfg=json.dumps(cfg,ensure_ascii=False),**data)
            print(dest,len(data["ids"]),"replayed",flush=True)
    out=inspect(o.tag,folder)
    print("illegal/cuts/trials",out["illegal"],out["cuts"],out["trials"])
    for k,d in out["total"].items():
        if d["n"]:
            print(k,d["n"],*[round(d[a]["value"]*100,2) for a in ("gross","first","later","control","gain","loss")])
    if o.report:
        store("leverage-"+folder.name,out)


if __name__=="__main__":
    guard(main)
