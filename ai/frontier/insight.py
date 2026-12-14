"""棋譜を再生し、目先で見えたことと2・3・5手先の読み、強いAIの確認を区別する。CPU専用。
python -m frontier.insight baseline
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import time

import numpy as np

from .arena import STORE, read, save, sha
from .core import ROOT, State, TO, lib, ptr, rules
from .measure import C
from .train import low_priority

DEST=ROOT/"data"/"insight"
VERSION=2  # 反実仮想で権利が消えた後は、将来チェスに入れない駒種を同一視
VIEW=("ply local mode phase stage side first fixed legal material positional right can_keep "
      "unique good top spread explored").split()
V={k:i for i,k in enumerate(VIEW)}
EVENT=("game token side actual target sample start mode phase ply local score "
       "material positional now0 now2 now3 now5 hold0 hold2 hold3 hold5 drop0 drop2 drop3 drop5 "
       "hold_n hold_good hold_top hold_range hold_read drop_n drop_good drop_top drop_range drop_read "
       "now_fixed hold_fixed").split()
E={k:i for i,k in enumerate(EVENT)}
GAME=("tail tail_side tail_true shifts eligible used eligible1 eligible2 forced "
      "start_final final_moves adverse multiple meaningful volatile fixed_moves fixed_adverse fixed_multiple "
      "fixed_meaningful fixed_volatile before_expiry expiry lock1 lock2 "
      "adverse_games rescued_games distinct_final first_use second_use first_opportunity second_opportunity").split()
G={k:i for i,k in enumerate(GAME)}


def view(rule, row, line, detailed=True):
    a=np.empty((len(line),len(VIEW)),np.float32)
    line=np.ascontiguousarray(line,dtype=np.uint16)
    fail=lib.fr_view(ptr(rule),int(row[C["start"]]),ptr(line),len(line),int(row[C["phases"]]),int(detailed),ptr(a))
    if fail:
        raise ValueError(("棋譜検査",fail,row[:10]))
    return a


def probe(s,m,width=2):
    if not 1<=width<=6:
        raise ValueError("幅は1〜6")
    a=np.empty(26,np.float32)
    if not lib.st_probe(s.h,int(m),width,ptr(a)):
        raise ValueError(("温存と変更を比較できない",s.info(),m,s.moves()))
    return a


def trailing(m, threshold=.85):
    high=(m[:,[V["material"],V["positional"]]]>=threshold).all(1)
    low=(m[:,[V["material"],V["positional"]]]<=1-threshold).all(1)
    leads=high.astype(int)-low
    if not len(m) or not leads[-1]:
        return 0,0
    same=np.flatnonzero(leads!=leads[-1])
    n=len(m)-(int(same[-1])+1 if len(same) else 0)
    return (n,leads[-1]) if n>=3 else (0,0)


def observe(args):
    i,r,row,line,width,seed=args
    rule=rules(**r)
    a=view(rule,row,line)
    moves=a[:,V["stage"]]==0
    phase=a[:,V["phase"]]
    choice=a[:,V["can_keep"]]==1
    actual=line>=TO
    idx=np.flatnonzero(choice&actual).tolist()
    sample=[]
    rng=np.random.default_rng(seed+int(row[C["uid"]]))
    for p in (1,2):
        loc=np.flatnonzero(choice&(phase==p))
        if len(loc):
            k=int(rng.choice(loc))
            sample.append(k)
            if k not in idx:
                idx.append(k)
    events=[]
    if idx:
        s=State(int(row[C["start"]]),rule)
        prev=0
        for j in sorted(idx):
            for m in line[prev:j]:
                s.apply(m)
            prev=j
            z=a[j]
            who=int(z[V["side"]])
            player=1 if who==z[V["first"]] else -1
            for target in s.moves():
                if target<TO:
                    continue
                chosen=int(line[j]==target)
                if j in sample or chosen:
                    events.append([i,j,who,chosen,int(target-TO),int(j in sample),row[C["start"]],
                                   z[V["mode"]],z[V["phase"]],z[V["ply"]],z[V["local"]],
                                   (row[C["result"]]*player+1)/2,*probe(s,target,width)])
    v=a[moves]
    tail,side=trailing(v)
    last=int(row[C["phases"]])
    q=v[v[:,V["phase"]]==last]
    if len(q)!=row[C["len1"]+last-1]:
        raise ValueError("最終区間")
    turn1=q[:,V["side"]]==q[:,V["first"]]
    static=q[:,V["positional"]]
    adverse=np.where(turn1,static,1-static)<=.35
    multiple=(q[:,V["good"]]>=2)
    useful=multiple & (q[:,V["spread"]]>=.1)
    fixed=q[:,V["fixed"]]>0
    # 動きが大きかった手。最後の勝敗そのものを驚きに含めない。
    change=np.abs(np.diff(static,append=static[-1] if len(q) else .5))>=.15
    phases=v[:,V["phase"]]
    allows=v[:,V["right"]]>0
    used=[(actual&(phase==k)).any() for k in (1,2)]
    offered=[(choice&(phase==k)).sum() for k in (1,2)]
    def locked(k):
        return (phases==k).any() and not (choice&(phase==k)).any() and not used[k-1]
    def first_for(k,mask):
        ids=np.flatnonzero(mask&(phase==k))
        return a[ids[0],V["local"]] if len(ids) else -1
    expiry=int(r["limit2"]<0 and last==2 and fixed.any())
    score=row[C["result"]]
    y=[tail,side,int(side!=0 and score==side),int((np.abs(np.diff(v[:,V["positional"]]))>=.15).sum()),
       allows.sum(),actual.sum(),*offered,(actual&~choice).sum(),
       len(v)-len(q),len(q),adverse.sum(),(adverse&multiple).sum(),useful.sum(),change.sum(),
       fixed.sum(),(fixed&adverse).sum(),(fixed&adverse&multiple).sum(),(fixed&useful).sum(),(fixed&change).sum(),
       ((phases==2)&allows).sum(),expiry,locked(1),locked(2),adverse.any(),(adverse&multiple).any(),
       (q[:,V["unique"]]>=2).sum(),first_for(1,actual),first_for(2,actual),first_for(1,choice),first_for(2,choice)]
    return y,events


def collect(path,width=2,threads=5):
    folder=DEST/path.parent.name
    out=folder/(path.stem+f"-v{VERSION}-w{width}.npz")
    source=sha(path)
    if out.exists():
        with np.load(out,allow_pickle=False) as d:
            if str(d["source"])==source and int(d["version"])==VERSION:
                return out
        raise ValueError(f"分析条件か元の棋譜が変わりました {out}")
    cfg,x,lines=read(path)
    items=list(cfg["rules"].values())
    start=time.monotonic()
    tasks=((i,items[int(row[0])],row,l,width,cfg["seed"]) for i,(row,l) in enumerate(zip(x,lines)))
    with ThreadPoolExecutor(threads) as ex:
        results=list(ex.map(observe,tasks))
    y=np.array([v for v,_ in results],np.float32)
    e=np.array([a for _,events in results for a in events],np.float32).reshape(-1,len(EVENT))
    assert y.shape==(len(x),len(GAME)) and np.isfinite(y).all() and np.isfinite(e).all()
    save(out,source=source,version=VERSION,width=width,y=y,e=e,game=GAME,event=EVENT,dll=Path(lib._name).name)
    print(path.name,len(y),"games",len(e),"probes",round(time.monotonic()-start,2),"seconds",flush=True)
    return out


def data(tag,width=2,threads=5,compute=True):
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        out=DEST/tag/(path.stem+f"-v{VERSION}-w{width}.npz")
        if compute:
            collect(path,width,threads)
        with np.load(out,allow_pickle=False) as d:
            assert str(d["source"])==sha(path) and int(d["version"])==VERSION
            y,e=d["y"],d["e"]
        yield path,cfg,x,lines,y,e


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--width",type=int,default=2)
    p.add_argument("--threads",type=int,default=5)
    o=p.parse_args()
    low_priority()
    for tag in o.tags:
        paths=sorted((STORE/tag).glob("*.npz"))
        if not paths:
            raise ValueError("対局がありません "+tag)
        for path in paths:
            collect(path,o.width,o.threads)


if __name__=="__main__":
    main()
