"""切り札の圧迫と5手の強制勝ちを、着手前の独立な二つの評価で分ける。"""
import argparse
import contextlib
import io
import re

import numpy as np
import torch

from .arena import STORE, VERSIONS, read,save,sha
from .core import ROOT,NPL,NGL,State,lib,ptr,rules
from .evidence import files,store
from .net import fast, load
from .train import check_stop,low_priority
from .trump import DEST,F,calculate,fingerprint

WEIGHTS={"a50":"lab/school-a/s050","b52":"lab/school-b/s052"}


def planes_for(tag,key,rows):
    total=len(rows)
    pl=np.zeros((total,NPL),np.uint64)
    gl=np.zeros((total,NGL),np.float32)
    prev=None
    for i,r in enumerate(rows):
        name=r["sample"]
        if name!=prev:
            cfg,x,lines=read(STORE/tag/(name+".npz"))
            ru=rules(**cfg["rules"][key])
            ru[23]=VERSIONS["cycle-2"]
            prev=name
        j=int(r["game"])
        if int(x[j,1])!=r["start"]:
            raise ValueError("対局の開始種目")
        s=State(r["start"],ru)
        for m in lines[j][:r["token"]]:
            s.apply(m)
        info=s.info()
        if (info["stage"]!=0 or info["mode"]!=2 or info["ply"]+1!=r["ply"] or info["turn"]!=r["actor"]):
            raise ValueError("着手前の盤を再現できません")
        lib.st_feat(s.h,ptr(pl[i]),ptr(gl[i]))
    return torch.from_numpy(pl),torch.from_numpy(gl)


@torch.inference_mode()
def rate(path,pl,gl):
    model,_=load(path,"cpu")
    net=fast(model,False)
    ans=[]
    for start in range(0,len(pl),128):
        check_stop()
        x=net.planes(pl[start:start+128]).float().to(memory_format=torch.channels_last)
        _,_,v=net.trunk(x,gl[start:start+128])
        p=v[:,:3].softmax(1)
        ans.append((p[:,0]+.5*p[:,1]).numpy())
    return np.concatenate(ans)


def evaluate(tag,key,rows):
    dest=DEST/tag/key/"prior.npz"
    models={k:ROOT/"models"/(name+".pt") for k,name in WEIGHTS.items()}
    src={k:sha(v) for k,v in models.items()}
    import json
    digest=json.dumps([fingerprint(),files(STORE/tag),src],sort_keys=True)
    if not dest.exists():
        pl,gl=planes_for(tag,key,rows)
        answers=np.column_stack([rate(path,pl,gl) for path in models.values()])
        save(dest,estimates=answers,source=digest)
    with np.load(dest,allow_pickle=False) as z:
        if str(z["source"])!=digest:
            raise ValueError("棋譜またはAIが違います")
        scores=z["estimates"]
    if scores.shape!=(len(rows),2) or not np.isfinite(scores).all() or scores.min()<0 or scores.max()>1.00001:
        raise ValueError("評価の範囲")
    return src,scores


def facts(r):
    a=r["table"]
    j=int(np.flatnonzero(a[:,F["move"]]==r["actual"])[0])
    aw,bw,al,bl,cw=[a[:,F[k]].astype(bool) for k in ("a5","b5","aLoss","bLoss","c5")]
    yes=a[:,F["safeSites"]]
    no=a[:,F["safeSites0"]]
    squeeze=(no>=3)&(yes<=1)&~bl&~bw
    stayed=not r["change"]
    return {k:int(v) for k,v in dict(
        n=1,a=aw.any(),b=bw.any(),onlyA=aw.any() and not bw.any(),
        onlyB=bw.any() and not aw.any(),both=aw.any() and bw.any(),
        necessary=bw.any() and not cw.any(),win=aw.any() or bw.any(),
        playedWin=bw[j] if stayed else aw[j],playedLoss=bl[j] if stayed else al[j],
        exists=squeeze.any(), decline=stayed, actual=stayed and squeeze[j],
        actualVoluntary=stayed and a[j,F["offer"]],
        actualVoluntarySqueeze=stayed and a[j,F["offer"]] and squeeze[j],
        reduced=stayed and yes[j]<no[j],safe=int(yes[j]) if stayed else 0,
        safe0=int(no[j]) if stayed else 0, noForce=stayed and not bl[j] and not bw[j],
        cutWhileSqueeze=not stayed and squeeze[j], actions=int(squeeze.sum()), total=len(a),
        early=(r["step"]<=15),middle=(16<=r["step"]<=30),late=(r["step"]>30),
    ).items()}


def separate(rows,scores,t=.65):
    out={}
    for k,mask in (("ahead",(scores>=t).all(axis=1)), ("behind",(scores<=1-t).all(axis=1)),
                   ("unclear",~((scores>=t).all(axis=1)|(scores<=1-t).all(axis=1)))):
        v=[r["tallies"] for r,m in zip(rows,mask) if m]
        out[k]={a:sum(r[a] for r in v) for a in rows[0]["tallies"]} if rows else {"n":0}
    return out


def report(tag,key,rows,scores,models,saving):
    ids=[]
    seen=set()
    for i,r in enumerate(rows):
        r["tallies"]=facts(r)
        group=r["sample"],r["game"]
        if group not in seen:
            ids.append(i)
            seen.add(group)
    first=[rows[i] for i in ids]
    score=scores[ids]
    def segment(p):
        ix=[j for j,r in enumerate(first) if p(r)]
        return separate([first[j]for j in ix],score[ix])
    result=dict(tag=tag,key=key,models=models,proof=fingerprint(),
                all=separate(rows,scores), first=separate(first,score),
                strict=separate(first,score,.75),
                a50=separate(first,score[:,0:1]), b52=separate(first,score[:,1:]),
                opening=segment(lambda r:r["phase"]==1), later=segment(lambda r:r["phase"]==2),
                mid=segment(lambda r:16<=r["step"]<=30),late=segment(lambda r:r["step"]>=31))
    for k in ("first","strict","opening","later"):
        for band,v in result[k].items():
            print(k,band,*(v.get(f,0) for f in ("n","win","playedWin","exists","decline","actual","reduced")))
    if saving:
        store("pressure-"+tag+"-"+key,result)
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("key")
    p.add_argument("--threads",type=int,default=2,choices=range(1,5))
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if not all(re.fullmatch(r"[\w-]+",k)for k in(o.tag,o.key)):
        raise ValueError("対象")
    low_priority()
    torch.set_num_threads(o.threads)
    torch.set_num_interop_threads(1)
    with contextlib.redirect_stdout(io.StringIO()):
        rows=calculate(o.tag,o.key,o.threads)
    models,scores=evaluate(o.tag,o.key,rows)
    report(o.tag,o.key,rows,scores,models,o.report)


if __name__=="__main__":
    main()
