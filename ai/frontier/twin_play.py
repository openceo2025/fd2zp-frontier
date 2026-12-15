"""二択の前後で、実際に切る人・時刻・王・決着がどう変わるか。"""
import argparse
from collections import defaultdict
import json
import math

import numpy as np

from .arena import read,STORE
from .core import State,TWIN,KEEP,GO,REV,TO,rules
from .evidence import files,store
from .reader import DATA,DEPTHS,game_seed,fingerprint,match,replay
from .train import check_stop,low_priority
from .twin_build import plan
from .twin_proof import ALT


def short(name):
    first=plan()[name]
    ru=rules(**first)
    for a in DEPTHS:
        for b in DEPTHS:
            path=DATA/"twins"/f"{name}-{a}-{b}.npz"
            cfg,x,lines=read(path)
            if cfg!=dict(version=fingerprint(),rules=first,width=6,first=a,second=b,varied=10,n=120,seed=1365839):
                raise ValueError("読みの深さ比較")
            for j,(row,line) in enumerate(zip(x,lines,strict=True)):
                start=j//120
                seed=game_seed(cfg["seed"],start,a,b,j%120)
                if row[:3].tolist()!=[start,a,b] or row[-1]!=seed:raise ValueError("乱数と席")
                if start==GO:
                    replay(ru,row,line)
                yield (a,b,seed),start,line
            if len(lines)!=360:raise ValueError("棋譜の件数")


def trained(name):
    expected=plan()
    for file in sorted((STORE/"twins").glob("*.npz")):
        cfg,x,lines=read(file)
        if (list(cfg["rules"].items())!=list(expected.items()) or cfg["sims"]!=16 or
                not cfg["paired_variants"] or len(x)!=cfg["n"]*30):
            raise ValueError("二択の条件")
        i=list(expected).index(name)
        for v,line in zip(x,lines,strict=True):
            if v[0]!=i:continue
            yield (file.name[:3],cfg["seed"],int(v[25]-1)//len(expected)),int(v[1]),line


def frame(q,line):
    s=State(GO,q)
    has=0
    action=0
    owner=None
    turn=None
    extra=0
    steps=0
    at=-1
    for j,u in enumerate(line):
        m=int(u)
        if m>=TO and owner is None:
            if m!=TO+REV:raise ValueError("移行先")
            owner=1-s.info()["turn"]
        elif owner is not None and m>=KEEP:
            choices=s.moves().tolist()
            if choices not in ([KEEP,TO],[KEEP,TO,ALT]) or m not in choices:raise ValueError(choices)
            steps+=1
            has+=int(ALT in choices)
            if m!=KEEP:
                turn=s.info()["phasePly"]
                action=m
                if ALT in choices:
                    at=j
                    kings=[]
                    for z in choices[1:]:
                        t=s.copy()
                        t.apply(z)
                        kings.append(t.board().index("k" if owner==0 else "K"))
                    extra=int(len(set(kings))==2)
        if m not in s.moves():raise ValueError(("対局手順",s.info(),m))
        s.apply(m)
    info=s.info()
    if info["stage"]!=2:raise ValueError("未完")
    result=None if info["reason"]==9 else .5 if info["winner"]==2 else float(info["winner"]==info["first"])
    held=None if owner is None or result is None else result if owner==info["first"] else 1-result
    return dict(result=result,owner=owner,ownerScore=held,ply=info["ply"],access=steps,offered=has,
                turn=turn,extra=extra,alt=action==ALT,at=at,reason=info["reason"],
                tail=info["phasePly"] if turn is not None else None)


def continuation(ru,line,info,depth):
    at=info["at"]
    if at<0:raise ValueError("二択なし")
    out=[]
    for king in (TO,ALT):
        prefix=line[:at].tolist()+[king]
        row,seq=match(ru,GO,prefix,depth[0],depth[1],6,0,5)
        score=None if row[1]==9 else .5 if row[0]==2 else float(row[0]==info["owner"])
        if not seq:raise ValueError("指し切り")
        if line[at]==king:
            # 序盤の多様化は過ぎているはず。着手列も照合。
            if row[2]-len(seq)>=10 and (seq!=line[at+1:].tolist() or score!=info["ownerScore"]):
                raise ValueError(("指し直し",prefix,row))
        out.append(score)
    return out


def contrast(x,y):
    a=np.array(x,float);b=np.array(y,float)
    if a.shape!=b.shape:raise ValueError("件数")
    ok=np.isfinite(a)&np.isfinite(b)
    d=(b-a)[ok]
    if not len(a):return {}
    def means(z):
        return [float(np.nan_to_num(z,nan=k).mean())for k in (0.,1.)]
    return dict(n=len(a),used=len(d),base=means(a),choice=means(b),
                delta=float(d.mean()) if len(d) else None,
                se=float(d.std(ddof=1)/math.sqrt(len(d))) if len(d)>1 else None,
                worst=[means(b)[0]-means(a)[1],means(b)[1]-means(a)[0]],
                up=int((d>0).sum()),down=int((d<0).sum()))


def summarize(a):
    def describe(x):
        valid=[t for t in x if t["result"] is not None]
        scores=[r["ownerScore"] for r in valid if r["owner"] is not None]
        return dict(done=len(valid),entered=len(scores),ownerScore=sum(scores)/len(scores) if scores else None,
                    can=sum(t["access"]>0 for t in valid),offered=sum(t["offered"]>0 for t in valid),
                    declined=sum(t["offered"]>0 and t["at"]<0 for t in valid),
                    cut=sum(t["turn"]!=None for t in valid),third=sum(t["turn"]==3 for t in valid),
                    choice=sum(t["at"]>=0 for t in valid),alt=sum(t["alt"] for t in valid),
                    opponent=sum(t["alt"] and t["extra"] for t in valid),
                    mate1=sum(t["tail"]==1 and t["reason"]==2 for t in valid),
                    under=[sum(t["tail"] is not None and t["tail"]<=n for t in valid)for n in (3,5)])
    base,choice,cf=zip(*a,strict=True)
    score=contrast([r["result"]for r in base],[r["result"]for r in choice])
    interventions=[(r,y) for r,y in zip(choice,cf) if y]
    counter={}
    for key,sub in (("all",interventions),("changed",[p for p in interventions if p[0]["extra"]]),
                    ("same",[p for p in interventions if not p[0]["extra"]])):
        if sub:
            u,v=zip(*(p[1]for p in sub))
            z=[p[1][int(p[0]["alt"])]for p in sub]
            counter[key]=dict(alt=contrast(u,v),picked=contrast(u,z))
    return dict(score=score,base=describe(base),choice=describe(choice),branch=counter)


def review(neural=False,report=False):
    if not TWIN:raise ValueError("FRONTIER_TWIN=1")
    src=trained if neural else short
    out={}
    for key in plan():
        if key.endswith("-q"):continue
        a=rules(**plan()[key]);b=rules(**plan()[key+"-q"])
        tested=0
        strata=defaultdict(list)
        seen=set()
        differed=0
        for (id1,i,x),(id2,j,y) in zip(src(key),src(key+"-q"),strict=True):
            if id1!=id2 or i!=j or (i,id1) in seen:raise ValueError("対応")
            seen.add((i,id1))
            if i!=GO:
                tested+=1
                if not np.array_equal(x,y):differed+=1
                continue
            if len(strata["all"])%100==0:check_stop()
            v=frame(a,x)
            w=frame(b,y)
            if v["offered"]:raise ValueError("一択の条件")
            z=continuation(b,y,w,id1[:2]) if not neural and w["at"]>=0 else None
            sample=(v,w,z)
            strata["all"].append(sample)
            group=id1[0] if neural else str(id1[0])+str(id1[1])
            strata[group].append(sample)
            if not neural and id1[0]==id1[1]:strata["equal"].append(sample)
        if not neural and (differed or len(seen)!=3240):raise ValueError((key,tested,differed))
        if neural and len(seen)!=1200:raise ValueError("学習の対局数")
        out[key]=dict(other=tested,differed=differed,results={k:summarize(v)for k,v in strata.items()})
        print(key,tested,differed,len(strata["all"]),flush=True)
    if report:
        folder=STORE/"twins" if neural else DATA/"twins"
        store("twins-"+("trained" if neural else "short"),dict(files=files(folder),rules=plan(),results=out))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--neural",action="store_true")
    low_priority()
    opt=p.parse_args()
    review(opt.neural,opt.report)
