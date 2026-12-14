"""リバーシから3手で勝てるなら毎回決める読み手を、元の棋譜に正確に当てる。"""
import argparse
from collections import defaultdict
import re

import numpy as np
from .arena import read,sha,STORE
from .balance import clustered_moments
from .evidence import files,store
from .force import K,DIR,process,fingerprint
from .measure import C
from .train import low_priority


def matrix(start,score,final,length,events):
    """行が先手、列が後手。0=元、1=王手、2=王手なしも含む。"""
    state=np.zeros((3,3,5),float)
    state[:,:,0]=score
    state[:,:,1]=final
    state[:,:,2]=length
    prev=0
    # 時系列で最後の機会まで読むが、既に確定した組の結果は書き換えない。
    for row in events:
        total,quiet,side,ply=map(lambda k:int(row[K[k]]),("force","quiet","who","ply"))
        if total<=0:
            continue
        if start not in (1,2) or ply<=prev or ply>length or not 0<=quiet<=total or side not in (0,1):
            raise ValueError("詰み記録の順序、手番、ルール")
        prev=ply
        minimum=1 if total>quiet else 2
        first=side==1  # チェス開始ならリバーシから変えられない。ほかは黒先。
        for a in range(3):
            for b in range(3):
                if (a if first else b)>=minimum and not state[a,b,3]:
                    state[a,b]=[int(first),0,ply+2,1 if first else -1,minimum]
    return state


def opening(start,line):
    n=0
    for end,t in enumerate(line):
        n+=t<=0xc000
        if n==9:
            return start,line[:end].tobytes()
    return start,line.tobytes()


def gather(tag,key,threads=2):
    paths=sorted((STORE/tag).glob("*.npz"))
    if not paths:
        raise ValueError(tag)
    if not all(any((DIR/tag/key/(p.stem+"-"+ext+".npz")).exists()
                   for ext in ("full","short")) for p in paths):
        process(tag,key,threads,False)
    series=[]
    groups={}
    env={}
    spec=None
    source=fingerprint()
    for p in paths:
        cfg,x,lines=read(p)
        if spec is not None and spec!=cfg["rules"][key]:
            raise ValueError("版が変わりました")
        spec=cfg["rules"][key]
        if spec["order"]!=1 or spec["changes"]!=2 or spec["again"]!=0:
            raise ValueError("循環固定・宣言後は相手からの実験専用")
        label=p.stem.split("-")
        group="-".join(label[:2])
        settings={k:v for k,v in cfg.items() if k not in ("seconds","seed","dll","n","rules")}
        if env.setdefault(group,settings)!=settings:
            raise ValueError("AI設定が混在")
        cache=next(f for ext in ("full","short") if (f:=DIR/tag/key/(p.stem+"-"+ext+".npz")).exists())
        with np.load(cache,allow_pickle=False) as z:
            if str(z["digest"])!=source+sha(p):
                raise ValueError(f"検算の対象が変わりました {cache}")
            events=z["block"]
        wanted=list(cfg["rules"]).index(key)
        by_game=defaultdict(list)
        for row in events:
            j=int(row[K["game"]])
            if x[j,C["job"]]!=wanted or x[j,C["result"]]!=row[K["winner"]]:
                raise ValueError("元の対局と対応しません")
            if row[K["force"]]:
                by_game[j].append(row)
        for j in np.flatnonzero(x[:,C["job"]]==wanted):
            a=x[j]
            m=int(a[C["start"]])
            cut=a[C["reason"]]==9
            group_id=groups.setdefault(opening(m,lines[j]),len(groups))
            comp=matrix(m,(float(a[C["result"]])+1)/2,int(a[C["final"]]),int(a[C["plies"]]),by_game[j])
            series.append((group,m,cut,group_id,comp))
    return spec,env,series


def summary(series):
    _,start,cut,groups,points=map(np.asarray,zip(*series))
    panels={}
    for a in range(3):
        for b in range(3):
            cells=[]
            for m in range(3):
                sel=(start==m)&~cut
                if not sel.any():
                    raise ValueError("開始別の対局が不足")
                x=points[sel,a,b]
                before=points[sel,0,0,0]
                delta=x[:,0]-before
                n=int(sel.sum())
                endings=np.bincount(x[:,1].astype(int),minlength=3)
                missed=int(((x[:,3]!=0)&(delta!=0)).sum())
                cells.append(dict(n=n,cut=int((cut&(start==m)).sum()),score=clustered_moments(x[:,0],groups[sel]),
                    delta=clustered_moments(delta,groups[sel]),first=int((x[:,3]==1).sum()),
                    second=int((x[:,3]==-1).sum()),quiet_only=int((x[:,4]==2).sum()),
                    changed=missed,went_up=int((delta>0).sum()),went_down=int((delta<0).sum()),
                    plies=float(x[:,2].mean()),endings=endings.tolist()))
            rates=[m["score"]["value"] for m in cells]
            endings=np.mean([np.array(m["endings"])/m["n"] for m in cells],axis=0)
            panels[f"{a}-{b}"]=dict(cells=cells,gap=max(rates)-min(rates),scores=rates,final=endings.tolist())
    return panels


def analyze(tag,key,threads):
    spec,env,series=gather(tag,key,threads)
    grouped={g:summary([r for r in series if r[0]==g]) for g in sorted(env)}
    return dict(plans=env,rules=spec,by_group=grouped,combined=summary(series))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if not 1<=o.threads<=6 or not all(re.fullmatch(r"[\w-]+",v) for v in [o.tag,*o.keys]):
        p.error("設定")
    low_priority()
    r=dict(tag=o.tag,files=files(STORE/o.tag),source=fingerprint(),variants={})
    for name in o.keys:
        r["variants"][name]=v=analyze(o.tag,name,o.threads)
        for m in ("0-0","2-0","0-2","1-1","2-2"):
            w=v["combined"][m]
            print(name,m,*(round(100*a,2)for a in (*w["scores"],w["gap"],*w["final"])),
                  [cell["changed"] for cell in w["cells"]])
    if o.report:
        store("strike-"+o.tag+"-"+"-".join(o.keys),r)


if __name__=="__main__":
    main()
