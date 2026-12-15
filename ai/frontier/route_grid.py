"""2番目がリバーシの場合だけ、早く王を使える案。新規の組と乱数で検査する。

FRONTIER_TWIN=1 python -m frontier.coexist frontier.route_grid --run
FRONTIER_TWIN=1 python -m frontier.route_grid --report
"""
import argparse

import numpy as np

from .arena import STORE,read
from .bridge import cell
from .core import TWIN,State,KEEP,TO,rules
from .cup import MODELS
from .evidence import REPORT,read as json_file,store
from .matched import setup,run
from .route_plan import BASE,FIXED,routes,plan
from .royal_train import STUDENTS
from .shortlist import risk
from .train import low_priority
from .twin_build import export


SCREEN="route-grid"
REPEAT="route-follow"
CONFIG={SCREEN:(180,32,5617493,(STUDENTS[:1],STUDENTS[1:],STUDENTS)),
        REPEAT:(600,32,6527821,(STUDENTS[:1],STUDENTS[1:],STUDENTS,MODELS[:1],MODELS[1:],MODELS))}


def choices(tag):
    short=json_file(REPORT/"route-reader.json")
    candidates=short["selected"]
    if candidates[:2]!=FIXED or len(candidates)!=6 or len(set(candidates+BASE))!=10:
        raise ValueError("指名案")
    specs=plan()
    selected=json_file(STORE/"route-choices.json")
    if selected!={k:specs[k]for k in BASE+candidates}:raise ValueError("読みによる選出")
    if tag==SCREEN:return BASE+candidates
    leader=json_file(REPORT/(SCREEN+".json"))["selected"]
    if leader not in candidates:raise ValueError("候補外")
    return ["wave","reply15f4",leader]


def experiment(tag):
    if not TWIN:raise ValueError("FRONTIER_TWIN=1")
    cards,jobs=routes()
    keys=choices(tag)
    parts={k:cards[k]for k in keys}
    arms={code:dict(start=jobs[code][0],rule=jobs[code][1],prefix=[])for k in keys for code in parts[k]}
    if any([arms[p]["start"]for p in cols]!=[0,1,2] for cols in parts.values()):
        raise ValueError("各開始が必要")
    return parts,arms


def access(rule,start,line):
    s=State(start,rule)
    # 実際に選べた手で、見送る行為も可能だったもの。
    org=[0,0]
    play=[0,0]
    king=0
    alt=0
    for m in line:
        if m>=KEEP:
            j=s.info()["phase"]-1
            choices=s.moves().tolist()
            if KEEP in choices and any(v>=TO for v in choices):org[j]+=1
            play[j]+=int(m>=TO)
            if TO+3 in choices:
                king+=1
                alt+=int(m==TO+3)
        s.apply(m)
    info=s.info()
    if sum(play)+1!=info["phase"] or info["stage"]!=2:raise ValueError("宣言回数")
    return [1,int(org[0]>0),play[0],int(org[1]>0),play[1],int(king>0),alt]


def audit(path,cfg):
    items=list(cfg["arms"].values())
    params=[rules(**v["rule"])for v in items]
    a=np.zeros((len(items),7),int)
    for p in sorted((STORE/path).glob("*.npz")):
        settings,x,lines=read(p)
        if settings["arms"]!=cfg["arms"]:raise ValueError("条件")
        for row,line in zip(x,lines,strict=True):
            k=int(row[0])
            if row[4]!=9:a[k]+=access(params[k],int(row[1]),line)
    return a


def score(values):
    mu,var=map(np.stack,zip(*values))
    return risk(mu.mean(0),var.sum(0)/len(values)**2)


def compare(arms,parts,data,opportunities):
    keys=list(arms)
    output={}
    for name,ids in parts.items():
        js=[keys.index(k) for k in ids]
        group=[x[:,js,:].reshape(-1,x.shape[-1])for x in data]
        cells=[cell(x) for x in group]
        strata=[score([v]) for v in cells]
        pooled=score(cells)
        selected=np.concatenate(group)
        complete=selected[selected[:,4]!=9]
        opp=np.sum(opportunities,axis=0)[js]
        if len(complete)!=sum(opp[:,0]):raise ValueError("機会の分母")
        timing=[int(v)for v in np.bincount(complete[:,7].astype(int),minlength=4)[1:]]
        medians=[float(np.median(complete[complete[:,1]==m,8]))for m in range(3)]
        tail=complete[complete[:,7]>1]
        last=tail[np.arange(len(tail)),tail[:,7].astype(int)+8]
        output[name]=dict(games=len(selected),cut=len(selected)-len(complete),pooled=pooled,groups=strata,
                          worst=max(v["worst"]for v in strata),access=opp.tolist(),phases=timing,median=medians,
                          tail=np.percentile(last,[25,50,75]).tolist()if len(last) else None)
        print(name,"first",np.round(np.array(pooled["first"])*100,2),"gap",round(pooled["gap"]*100,2),
              "final",np.round(np.array(pooled["finals"])*100,2),"worst",round(output[name]["worst"]*100,2),
              "passes",pooled["point"])
    return output


def execute(tag,play,report):
    parts,arms=experiment(tag)
    n,sims,seed,groups=CONFIG[tag]
    print(tag,"arms",len(arms),"games",len(arms)*n*len(groups),list(parts),flush=True)
    if not (play or report):return
    history=[]
    data=[]
    a=[]
    for gi,pair in enumerate(groups):
        cfg=setup(arms,n,sims,seed+gi*100003,pair)
        path=tag+"/"+str(gi)
        x,h=run(path,cfg,1080,play,report)
        history.append(h)
        data.append(x)
        if report:a.append(audit(path,cfg))
    if not report:return
    results=compare(arms,parts,data,a)
    selected=None
    if tag==SCREEN:
        def rank(k):
            obj=results[k]
            return round(obj["worst"],10),round(obj["pooled"]["worst"],10),k
        selected=min((k for k in parts if k not in BASE),key=rank)
        print("next",selected)
        export("route-picked",{selected:plan()[selected]})
    elif json_file(STORE/"route-picked.json")!={list(parts)[-1]:plan()[list(parts)[-1]]}:
        raise ValueError("追試の不一致")
    store(tag,dict(arms=list(arms),lookup=parts,games=len(arms)*n*len(groups),history=history,
              access=["completed","can1","did1","can2","did2","twoKings","alternate"],
              results=results,selected=selected))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--run",action="store_true")
    p.add_argument("--report",action="store_true")
    p.add_argument("--follow",action="store_true")
    o=p.parse_args()
    low_priority()
    execute(REPEAT if o.follow else SCREEN,o.run,o.report)
