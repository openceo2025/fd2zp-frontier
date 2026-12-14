"""ゲーム上は同じ規則を別のパラメータで表したとき、AIが別物に見ていないか。
対局の勝率ではなく、同じ合法手に対する探索前の方策・価値の比較。
"""
import argparse
import json
import os
from pathlib import Path

os.environ["CUDA_VISIBLE_DEVICES"]=""
import numpy as np
import torch

from .arena import V13,STORE,sha
from .core import State,lib,NGL,NPL,ROOT,ptr,rules,KEEP,PASS,TO
from .evidence import store
from .net import fast,load

NETS=["lab/succession-a/s024","lab/seed-b/s040"]
# 固定の一巡、各自1回、任意。全ての組で、該当開始からの全戦略と得点が同じ。
BASE=dict(V13,crown=12,spark=2,limit2=0,hold2=23)
SAME=[
    ("C-flips",0,BASE,dict(BASE,spark=4)),
    ("C-check",0,BASE,dict(BASE,nocheck=1)),
    ("R-spots",2,dict(BASE,safe=4),dict(BASE,safe=8)),
    ("R-flips",2,BASE,dict(BASE,spark=4)),
    ("G-second",1,dict(BASE,hold2=22),BASE),
]

# リバーシ開始は4枚。各色k枚が要るならパスなしでも2k−4手より早くチェスに入れない。
# 免除条件ありのときには同じと扱えない。0手目での宣言そのものは常に不可能。
LIMITS=[
    ("R-before-count",2,BASE,dict(BASE,hold1=20)),
    ("R-first-flips",2,dict(BASE,hold1=18),dict(BASE,hold1=18,spark=4)),
    ("C-first",0,BASE,dict(BASE,hold1=1)),
    ("G-first",1,dict(BASE,spark=0),dict(BASE,spark=0,hold1=1)),
    ("C-second",0,dict(BASE,hold2=0),dict(BASE,hold2=1)),
    ("G-no-window",1,dict(BASE,hold2=1,response=2),dict(BASE,hold2=0,spark=0)),
]


def prefix(tag,mode,max_n):
    """既存の棋譜の最初の12手以内。初回宣言より前の実際の指し手を重複なく使う。"""
    candidates=set()
    for path in sorted((STORE/tag).glob("*.npz")):
        with np.load(path,allow_pickle=False) as f:
            x=f["x"]
            off,a=f["offsets"],f["moves"]
            variants=list(json.loads(str(f["cfg"]))["rules"].values())
            for i in np.where(x[:,1]==mode)[0]:
                if variants[int(x[i,0])].get("changes")!=2:
                    continue
                line=[]
                for m in a[off[i]:off[i+1]]:
                    if m>=TO:
                        break
                    if m<=PASS:
                        line.append(int(m))
                        candidates.add(tuple(line))
                    if len(line)>=12:
                        break
    ordered=sorted(candidates)
    if len(ordered)<max_n:
        raise ValueError("不足")
    idx=np.random.default_rng(894182+mode).choice(len(ordered),max_n,replace=False)
    return [ordered[j] for j in idx]


def observations(mode,rule,lines,old=False,canonical=False):
    ids=[]
    seen=[]
    v=rules(**rule)
    v[23]=2 if canonical else float(old)
    for l in lines:
        s=State(mode,v)
        for m in l:
            if s.info()["stage"]==1:
                s.apply(KEEP)
            if m not in s.moves():
                raise ValueError(("非合法",m,s.info(),l))
            s.apply(m)
        for _ in range(2):
            situation=s.info()["stage"]
            if situation==2:
                break
            moves=s.moves()
            plane=np.zeros(NPL,np.uint64)
            global_=np.zeros(NGL,np.float32)
            lib.st_feat(s.h,ptr(plane),ptr(global_))
            choice=np.array([lib.st_pol(s.h,int(m)) for m in moves],int)
            if len(choice)>1:
                seen.append((plane,global_,choice,situation))
                ids.append((s.board(),situation,moves.tobytes()))
            if not situation:
                break
            s.apply(KEEP)
    return ids,seen


@torch.inference_mode()
def evaluate(net,data):
    outputs=[]
    for i in range(0,len(data),128):
        x,g,idx,_=zip(*data[i:i+128])
        f=net.planes(torch.from_numpy(np.stack(x))).float().to(memory_format=torch.channels_last)
        _,logits,value=net.trunk(f,torch.from_numpy(np.stack(g)))
        w=value[:,:3].softmax(1).numpy()
        p=logits.numpy()
        for j,k in enumerate(idx):
            logits_=p[j,k].astype(float)
            e=np.exp(logits_-logits_.max())
            outputs.append((float(w[j,0]-w[j,2]),e/e.sum()))
    return outputs


def compare(net,first,second):
    a=evaluate(net,first)
    b=evaluate(net,second)
    out={}
    for i,name in enumerate(("move","change")):
        values=np.array([(abs(s-t)/2,int(p.argmax()!=q.argmax()),sum(abs(p-q))/2)
            for (_,_,_,stage),(s,p),(t,q) in zip(first,a,b,strict=True) if stage==i])
        if len(values):
            v,count,d=values.T
            out[name]=dict(n=len(values),different_top=int(count.sum()),total_variation=float(d.mean()),
                           mean_delta_score=float(v.mean()),largest_delta_score=float(v.max()))
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--old",action="store_true")
    p.add_argument("--limits",action="store_true")
    p.add_argument("--canonical",action="store_true")
    p.add_argument("--source",default="compass")
    p.add_argument("--nets",nargs="+",default=NETS)
    p.add_argument("--n",type=int,default=600)
    p.add_argument("--report")
    args=p.parse_args()
    if args.old and args.canonical:
        p.error("入力形式は1つだけ選べます")
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    paths={n:ROOT/"models"/(n+".pt") for n in args.nets}
    nets={n:fast(load(p,"cpu")[0],half=False) for n,p in paths.items()}
    data={}
    lines=[prefix(args.source,m,args.n) for m in range(3)]
    for item,m,a,b in (LIMITS if args.limits else SAME):
        k,x=observations(m,a,lines[m],args.old,args.canonical)
        j,y=observations(m,b,lines[m],args.old,args.canonical)
        if j!=k:
            raise ValueError("呼び出した局面の合法手が違います")
        varying=np.flatnonzero(np.any([p[1]!=q[1] for p,q in zip(x,y)],axis=0)).tolist()
        result={name:compare(net,x,y) for name,net in nets.items()}
        print(item,varying,[(name,*[(v["n"],v["different_top"],round(100*v["largest_delta_score"],2))
                                     for v in r.values()])for name,r in result.items()],flush=True)
        data[item]=dict(start=m,rules=[a,b],features=varying,comparisons=result)
    if args.report:
        extra=dict(canonical=args.canonical,limits=args.limits) if args.limits or args.canonical else {}
        store(args.report,dict(**extra,source=args.source,positions=args.n,legacy=args.old,dll=Path(lib._name).name,
                               models={k:sha(p) for k,p in paths.items()},observations=data))


if __name__=="__main__":
    main()
