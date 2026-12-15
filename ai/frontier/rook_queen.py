"""応答15の囲碁初手に Q / R を置き、黒と白の2人を独立に替える16条件。"""
import argparse
from itertools import permutations
import json
import math
import os
from pathlib import Path

import numpy as np

from .arena import STORE,VERSIONS,pack,prepare,read,save,sha
from .core import ROOT,EVEN,ONE,State,GO,CHESS,REV,KEEP,TO,lib,ptr,rules
from .cup import NEXT
from .evidence import files,store
from .measure import C
from .net import load,fast
from .play import Runner
from .train import low_priority,check_stop

KEY="reply15f4"
SEED=7726493
N=400
NAMES=("spot","piece","black","white")
GROUPS=(((0,), (0,)), # A同士
        ((1,), (3,)), # B同士
        ((0,1),(1,2))) # A対B、B対A
PATH=ROOT/"data"/"rook-queen"


def labels(pair):
    return [x for x in range(16) if (x&3) in GROUPS[pair][1]]


def token(x):
    return 0x8000|((1+((x>>2)&1))<<6)|(36 if x&8 else 27)


def factors(x):
    return ["e5" if x&8 else "d4","R" if x&4 else "Q","B36" if x&2 else "A36","B36" if x&1 else "A36"]


def planned():
    if not EVEN or ONE:raise ValueError("FRONTIER_EVEN=1")
    specs=json.loads((STORE/"frozen.json").read_text(encoding="utf8"))
    rec=json.loads((ROOT/"reports/frontier-next/bridge-result.json").read_text(encoding="utf8"))
    if specs!={KEY:rec["rules"][KEY]} or rec["selected"]["name"]!=KEY:raise ValueError("凍結条件")
    v=specs[KEY]
    if v["crown"]!=8 or v["hold2"]!=15 or v["spark"]!=4 or v["response"]!=1:raise ValueError("応答15")
    conf=dict(key=KEY,rule=v,n=N,models=list(NEXT),weights=[sha(ROOT/"models"/(m+".pt"))for m in NEXT],
              seed=SEED,sims=32,features="cycle-2",opening_noise_plies=16,consult=3,pro=[5000,8,4],
              judge=[20000,10,16],dll=Path(lib._name).name)
    p=rules(**v)
    p[23]=VERSIONS[conf["features"]]
    return conf,p


def jobs(ru,group,start,n):
    for i in range(start,start+n):
        for code in labels(group):
            # 自己対局でも a_first は先手がA系列かどうかに統一。
            yield i,(ru,code,GO,int(not (code&2)))


def play(ru,group,offset,count,nets,cfg):
    before=np.zeros(2,np.uint64)
    lib.ma_count(ptr(before))
    salts,batch=zip(*jobs(ru,group,offset,count))
    r=Runner(len(batch),2,int(os.getenv("FRONTIER_THREADS",6)),cfg["seed"])
    lib.fr_research(r.h,cfg["seed"])
    r.config(sims=cfg["sims"],noise_plies=cfg["opening_noise_plies"],noise=1.,keep=1,consult=3,judge=3,
             nets=(0,len(nets)-1),effort=(2000,6,1))
    r.jobs(batch,loop=False)
    r.prefixes([(token(b[1]),)for b in batch],salts,[-1]*len(batch))
    x=r.run_all(nets,log=120)
    x=r.verdicts(x,effort=cfg["judge"],play=cfg["pro"])
    if len(x)!=len(batch):raise ValueError("保存局数")
    curves=[r.line(i) for i in range(len(x))]
    after=np.zeros_like(before)
    lib.ma_count(ptr(after))
    if before[1]!=after[1]:raise RuntimeError("専用AIの応答")
    return dict(x=x,evals=r.evals,calls=after-before,**pack(curves))


def track(ru,row,line):
    """最初の一枚を追う。囲碁で盤から消えた後に同じ点に置かれた別の駒は追わない。"""
    s=State(GO,ru)
    place=int(line[0])&63
    color=1
    flips=0
    first_flip=0
    crowned=0
    lost=0
    last=False
    changed=0
    for j,word in enumerate(line):
        m=int(word)
        if m not in s.moves():raise ValueError(("棋譜",j,m,s.info()))
        info=s.info()
        if m<KEEP:
            last=False
            if place>=0 and info["mode"]==CHESS:
                if (m&63)==place:
                    place=(m>>6)&63
                    last=True
                elif ((m>>6)&63)==place:place=-1
        if m>=TO:changed+=1
        s.apply(m)
        if place>=0:
            piece=s.board()[place]
            if piece==".":place=-1
            else:
                now=int(piece.islower())
                if color!=now:
                    if m>=KEEP or info["mode"]!=REV:raise ValueError("反転")
                    flips+=1
                    if not first_flip:first_flip=info["ply"]+1
                    color=now
                if piece.upper()=="K":crowned=1
        if place<0 and not lost:lost=info["ply"]+int(m<KEEP)
    info=s.info()
    score=0 if info["winner"]==2 else (1 if info["winner"]==info["first"] else -1)
    if (info["stage"]!=2 or info["reason"]!=row[4] or info["mode"]!=row[5]
            or info["ply"]!=row[8] or score!=row[3] or row[7]!=changed+1):raise ValueError("終局結果")
    return [flips,first_flip,crowned,lost,place>=0,place>=0 and color==0,
            last and info["reason"]==2,last and info["reason"]==2 and color==0]


def interval(x,weights):
    a=np.asarray(x,float)
    w=np.asarray(weights,float)
    if a.ndim!=2 or w.shape!=(a.shape[1],):raise ValueError("組")
    sel=w!=0
    if not sel.any():raise ValueError("重み")
    valid=np.isfinite(a[:,sel]).all(1)
    y=a[valid][:,sel]@w[sel]
    if len(y)<2:raise ValueError("標本")
    v=float(y.mean())
    se=float(y.std(ddof=1)/math.sqrt(len(y)))
    low=float(np.where(np.isfinite(a),a*w,np.minimum(w,0)).sum(axis=1).mean())
    high=float(np.where(np.isfinite(a),a*w,np.maximum(w,0)).sum(axis=1).mean())
    return dict(n=len(y),value=v,se=se,lo=v-1.96*se,hi=v+1.96*se,worst=[low,high])


def effect(index):
    return np.array([(1 if k&index else -1)/8 for k in range(16)])


def allocation():
    result=np.zeros((4,16))
    for order in permutations(range(4)):
        k=0
        for j in order:
            z=k|(8>>j)
            result[j,z]+=1
            result[j,k]-=1
            k=z
    return result/24


def compare(scores):
    if np.shape(scores)[1:]!=(16,):raise ValueError("16条件")
    weights=allocation()
    v=np.zeros(16)
    v[-1]=1
    v[0]=-1
    if not np.allclose(weights.sum(axis=0),v):raise ValueError("分解の和")
    change=interval(scores,v)
    effects={k:interval(scores,effect(8>>j))for j,k in enumerate(NAMES)}
    complete=scores[np.isfinite(scores).all(axis=1)]
    attribution={k:interval(complete,w) for k,w in zip(NAMES,weights,strict=True)}
    if not math.isclose(sum(a["value"] for a in attribution.values()),interval(complete,v)["value"],abs_tol=1e-12):
        raise ValueError("両端との不一致")
    pair=[interval(scores,np.array([p*4 if j%4==i else 0 for j,p in enumerate(effect(4))])) for i in range(4)]
    piece=effects["piece"]
    positive=piece["value"]>=.05 and piece["lo"]>0
    return dict(cut=int(np.isnan(scores).sum()),change=change,reproduced=change["value"]>=.1,
                main=effects,byPair=pair,signal=positive,aligned=all(a["value"]>0 for a in pair),
                shapley=attribution,nComplete=len(complete))

def run(report=False,verify=False):
    low_priority()
    if not verify:
        if not os.getenv("FRONTIER_DUTY"):raise ValueError("GPUの監視を付ける")
        prepare()
    cfg,ru=planned()
    nets={}
    y=np.full((N,16),np.nan)
    desc=np.zeros((N,16,8),int)
    seen=np.zeros((N,16),bool)
    calls=0
    for group,(models,_) in enumerate(GROUPS):
        for start in range(0,N,100):
            check_stop()
            spec=dict(cfg,group=group,start=start,count=100)
            path=PATH/f"{group}-{start:03d}.npz"
            if not path.exists():
                if verify:raise ValueError(("未保存",path))
                for k in models:
                    if k not in nets:nets[k]=fast(load(ROOT/"models"/(NEXT[k]+".pt"))[0])
                save(path,cfg=json.dumps(spec),**play(ru,group,start,100,[nets[k] for k in models],cfg))
            original,x,lines=read(path)
            schedule=list(jobs(ru,group,start,100))
            if (spec!=original or len(x)!=len(schedule) or
                    not np.array_equal(np.sort(x[:,C["uid"]]),np.arange(1,len(schedule)+1))):
                raise ValueError(("組分け",path))
            with np.load(path,allow_pickle=False) as item:
                total,fault=map(int,item["calls"])
                if fault:raise ValueError("専用AIエラー")
                calls+=total
            for v,line in zip(x,lines,strict=True):
                i,(_,code,go,first)=schedule[int(v[C["uid"]])-1]
                if (seen[i,code] or v[:3].tolist()!=[code,go,first] or int(line[0])!=token(code)):
                    raise ValueError(("初手",i,code,v[:3]))
                seen[i,code]=True
                desc[i,code]=track(ru,v,line)
                if v[4]!=9:y[i,code]=(v[3]+1)*.5
            print(group,start,len(lines),"checked",flush=True)
    if not seen.all():raise ValueError("件数")
    result=compare(y)
    profiles=[]
    for i in range(16):
        scores=y[:,i]
        feats=desc[np.isfinite(scores),i]
        active=feats[:,1][feats[:,1]>0]
        lost=feats[:,3][feats[:,3]>0]
        profiles.append(dict(levels=factors(i),n=len(feats),score=float(np.nanmean(scores)),
               flipped=len(active),flips=int(feats[:,0].sum()),changedAt=float(np.median(active)) if len(active) else None,
               lost=len(lost),lostAt=float(np.median(lost)) if len(lost) else None,crowned=int(feats[:,2].sum()),
               still=int(feats[:,4].sum()),white=int(feats[:,5].sum()),mate=int(feats[:,6].sum()),whiteMate=int(feats[:,7].sum())))
    print(result["main"]["piece"],result["signal"],result["aligned"],calls)
    if report:store("rook-queen",dict(config=cfg,calls=calls,files=files(PATH),features=profiles,results=result))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--verify",action="store_true")
    p.add_argument("--report",action="store_true")
    opt=p.parse_args()
    run(opt.report,opt.verify)
