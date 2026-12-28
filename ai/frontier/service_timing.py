"""切り返しの時期を種目・段階別に調べる。加えて同じ局の同じ人に残った早期と終盤の二択。
FRONTIER_REPLY=1 python -B -m frontier.service_timing final3 final64 final256
"""
import argparse
from pathlib import Path
import numpy as np

from . import insight
from . import service_plan as plan
from .core import State, rules, TO, REPLY, lib
from .service_tactics import discovery
from .service_results import verified, FINALS
from .train import low_priority, check_stop

V,E=insight.V,insight.E
FIELDS=("positional","now5","hold5","drop5","hold_good","drop_good")


def match(view):
    """初めての早い機会と初めての遅い機会。別の人・別の段階は対応させない。"""
    by={}
    for j in np.flatnonzero(view[:,V["can_keep"]]):
        v=view[j]
        k=int(v[V["local"]])
        p=int(v[V["phase"]])
        m=int(v[V["mode"]])
        side=int(v[V["side"]])
        if p not in (1,2) or k<1:raise ValueError("機会の段階")
        if 15<k<31:continue
        pair=by.setdefault((p,m,side),[None,None])
        slot=int(k>=31)
        if pair[slot] is None:pair[slot]=int(j)
    return [(p,m,j,l) for (p,m,_),(j,l) in by.items() if j is not None and l is not None]


def read_match(rule,x,line):
    view=insight.view(rule,x,line,False)
    pairs=match(view)
    if not pairs:return []
    s=State(int(x[1]),rule)
    prev=0
    observed={}
    for j in sorted({k for _,_,i,l in pairs for k in (i,l)}):
        for code in line[prev:j]:s.apply(code)
        prev=j
        choice=[v for v in s.moves() if v>=TO]
        if len(choice)!=1:raise ValueError("宣言の候補数")
        marks=insight.probe(s,choice[0],2)
        observed[j]=np.array([marks[E[k]-E["material"]] for k in FIELDS],float)
    return [(p,m,observed[j],observed[l]) for p,m,j,l in pairs]


def switches(data,flag):
    return dict(early_only=int(np.sum(data[:,0]&~data[:,1]&flag)),
                late_only=int(np.sum(~data[:,0]&data[:,1]&flag)),
                both=int(np.sum(data[:,0]&data[:,1]&flag)),
                neither=int(np.sum(~data[:,0]&~data[:,1]&flag)),
                n=int(flag.sum()))


def summary(rows):
    z=np.asarray(rows,float).reshape(-1,2,len(FIELDS))
    if not np.isfinite(z).all():raise ValueError("局面評価")
    position,now,hold,lost,kept_good,lost_good=z.transpose(2,0,1)
    both=np.ones(len(z),bool)
    risk=(position<=float(np.float32(.35))).all(axis=1)
    lead=(position>=float(np.float32(.65))).all(axis=1)
    return dict(pairs=len(z),behind=switches((now-hold>=.1)&(now>=.35),risk),
                squeeze=switches((lost_good>=2)&(kept_good<=1),lead),
                better_now=switches(now-hold>=.1,both),
                better_wait=switches(hold-now>=.1,both),
                right=switches(hold-lost>=.1,both))


def run(name):
    if not REPLY:raise ValueError("FRONTIER_REPLY=1")
    meta,_=verified(name)
    tag=plan.BY_NAME[name].tag
    source=plan.REPORT/("decisions-"+name+".json")
    doc=plan.read(source)
    if doc["source"]!=plan.sha(plan.REPORT/(name+".json")):
        raise ValueError("検査元")
    key,=meta["rules"]
    ru=rules(**meta["rules"][key])
    events=[]
    rows=[]
    n=games=0
    for path,cfg,x,lines,_,e in insight.data(tag,2,1,False):
        check_stop()
        if cfg["rules"]!=meta["rules"]:raise ValueError("ルールの照合")
        cache=insight.DEST/tag/(path.stem+f"-v{insight.VERSION}-w2.npz")
        with np.load(cache,allow_pickle=False) as f:
            if str(f["dll"])!=Path(lib._name).name or list(f["event"])!=insight.EVENT:
                raise ValueError("分析の版")
        mask=x[:,4]!=9
        events.append(e[mask[e[:,E["game"]].astype(int)]])
        for i in np.flatnonzero(mask):
            got=read_match(ru,x[i],lines[i])
            n+=1
            games+=int(bool(got))
            rows.extend(got)
        print(name,path.name,n,games,len(rows),flush=True)
    e=np.vstack(events)
    if (n!=doc["observer"]["played"] or
            discovery(e)!=doc["observer"]["discovery"]):
        raise ValueError("元の標本を再現できません")
    grid=[]
    for m in range(3):
        phase=[]
        sample=discovery(e[e[:,E["mode"]]==m])["sample"]["by_phase_period"]
        for p in (1,2):
            pairs=[(start,end) for ph,mode,start,end in rows if ph==p and mode==m]
            phase.append(dict(period=sample[p-1],paired=summary(pairs)))
        grid.append(phase)
    for p,by_period in enumerate(doc["observer"]["discovery"]["sample"]["by_phase_period"]):
        for k,b in enumerate(by_period):
            for f in ("n","behind","saved","ahead","squeeze"):
                if sum(g[p]["period"][k][f] for g in grid)!=b[f]:raise ValueError("標本の内訳")
    overall=summary([(a,b) for _,_,a,b in rows])
    out=dict(source=plan.sha(source),games=n,games_with_pairs=games,paired=overall,by_mode=grid)
    plan.write(plan.REPORT/("timing-"+name+".json"),out,freeze=True)
    print(name,overall,flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("stages",choices=FINALS,nargs="+")
    low_priority()
    for name in parser.parse_args().stages:
        run(name)
