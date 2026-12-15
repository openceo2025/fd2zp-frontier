"""白の2手目の全応手と宣言を固定して、浅い選手の作戦を深い2人に移す。"""
import argparse
import json

import numpy as np

from .arena import pack,prepare,read,save,sha,verify
from .core import KEEP,REV,TO,ROOT,State,rules,lib
from .debut import notation
from .evidence import store
from .fourth import SPEC
from .narrow import run_net,verify_policy
from .net import fast,load
from .pressure import WEIGHTS
from .reader import WIDTH,fingerprint,match,replay
from .train import check_stop

BASE=ROOT/"data/second"
SEED=881207
PANEL=("r2","r3","r5","a50_8","b52_8")
TEST=("a50_64","b52_64")


def positions():
    rows=[]
    ru=rules(**SPEC)
    s=State(REV,ru)
    for a in sorted(map(int,s.moves())):
        t=s.copy()
        t.apply(a)
        assert t.info()["stage"]==0 and t.info()["turn"]==0
        branches={"free":[]}
        for b in sorted(map(int,t.moves())):
            u=t.copy()
            u.apply(b)
            if u.info()["stage"]==1:
                assert set(u.moves())=={KEEP,TO}
                branches[f"cut{b}"]=[b,TO]
                branches[f"wait{b}"]=[b,KEEP]
            else:branches[f"wait{b}"]=[b]
        rows.append(dict(start=REV,actor=0,prefix=[a],branches=branches))
    assert len(rows)==24 and sum(len(e["branches"]) for e in rows)==804
    return rows


def shallow(cfg,batch):
    ru=rules(**cfg["rule"])
    d=int(cfg["model"][1])
    games=[]
    lines=[]
    for j,r in enumerate(batch):
        for action in r["branches"].values():
            check_stop()
            pre=r["prefix"]+action
            seed=cfg["seed"]+cfg["offset"]+j+1
            info,l=match(ru,REV,pre,d,d,WIDTH,0,seed)
            w,reason,ply,last,n,t1,t2,nodes=info
            games.append([REV,d,d,.5 if w==2 else float(w==1),reason,ply,last,n,t1,t2,nodes,seed])
            lines.append(pre+l)
    return dict(x=np.array(games),**pack(lines))


def series(name,rows,cpu):
    neural=name in TEST or name in PANEL[-2:]
    cfg=dict(rule=SPEC,model=name,dll=sha(lib._name),seed=SEED,cpu=cpu)
    if neural:
        m,s=name.split("_")
        path=ROOT/"models"/(WEIGHTS[m]+".pt")
        cfg.update(sha=sha(path),sims=int(s),features="cycle-2")
    else:cfg.update(sha=fingerprint(),width=WIDTH)
    result=[]
    ru=rules(**SPEC)
    model=None
    hashes={}
    # 4初手ずつ。各白の手と宣言を1つの組に保つ。
    for i in range(0,len(rows),4):
        check_stop()
        batch=rows[i:i+4]
        arg=dict(cfg,records=batch,offset=i)
        target=BASE/name/f"{i:03}.npz"
        if not target.exists():
            if neural:
                if model is None:model=fast(load(path,"cpu")[0],False)
                r=run_net(arg,batch,model)
            else:r=shallow(arg,batch)
            save(target,cfg=json.dumps(arg),**r)
        hashes[target.name]=sha(target)
        saved,x,lines=read(target)
        if arg!=saved:raise ValueError("設定が変わりました")
        j=0
        for obj in batch:
            scores={}
            for k,action in obj["branches"].items():
                row,line=x[j],lines[j]
                verify_policy(ru,obj,line,k)
                if neural:
                    verify(SPEC,row,line)
                    assert int(row[0])==j and int(row[1])==REV and int(row[2])==0
                    white=.5-.5*float(row[3])
                else:
                    replay(ru,row,line)
                    white=1-float(row[3])
                scores[k]=None if row[4]==9 else white
                j+=1
            result.append(scores)
        if j!=len(x) or j!=len(lines):raise ValueError("件数が違います")
        print(name,i+len(batch),j,flush=True)
    return dict(settings=cfg,files=hashes,scores=result)


def propose(rows,panel):
    by_square={}
    for i,r in enumerate(rows):
        by_square.setdefault(r["prefix"][0]&63,[]).append(i)
    assert len(by_square)==4 and all(len(g)==6 for g in by_square.values())
    result={}
    for label,groups in (("square",by_square.values()),("piece",[[i] for i in range(len(rows))])):
        selected=[None]*len(rows)
        for indices in groups:
            def quality(code):
                values=[]
                for i in indices:
                    y=[panel[n]["scores"][i]["cut"+str(code)] for n in PANEL]
                    values.append(sum(.5 if k is None else k for k in y)*2)
                return min(values),sum(values),-code
            codes=set.intersection(*[{int(k[3:]) for k in rows[i]["branches"] if k.startswith("cut")} for i in indices])
            if codes:
                b=max(codes,key=quality)
                for i in indices:selected[i]=b
        result[label]=selected
    return result


def analyze(rows,policy,test):
    table=[]
    if None in policy:return dict(exists=False)
    cols=("cut","wait","free")
    marks=[]
    for i,b in enumerate(policy):
        v=[[test[n]["scores"][i][key+str(b) if key!="free" else key] for key in cols] for n in TEST]
        table.append(dict(black=notation(rows[i]["prefix"]),white=notation([b]),values=v))
        marks.append(v)
    data=np.asarray(marks,float)
    low,high=np.nan_to_num(data),np.nan_to_num(data,nan=1.)
    first=low[:,:,0]
    gains=first[:,:,None]-high[:,:,1:]
    flag=bool(first.mean(0).min()>=.60 and gains.mean(0).min()>=.10-1e-12)
    return dict(exists=True,order=list(cols),table=table,lower=low.mean(0).tolist(),upper=high.mean(0).tolist(),
                gains=gains.mean(0).tolist(),pressed=flag,both_win=int((first==1).all(1).sum()),
                both_loss=int((high[:,:,0]==0).all(1).sum()),either_loss=int((high[:,:,0]==0).any(1).sum()))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--cpu",type=int,default=2)
    args=p.parse_args()
    prepare(args.cpu)
    rows=positions()
    panel={k:series(k,rows,args.cpu) for k in PANEL}
    picks=propose(rows,panel)
    decision=json.dumps(dict(panel=panel,rows=rows,picks=picks),ensure_ascii=False,allow_nan=False)
    fixed=BASE/"choices.json"
    if not fixed.exists():
        with fixed.open("x",encoding="utf8") as f:f.write(decision)
    if fixed.read_text(encoding="utf8")!=decision:raise ValueError("選考方針が違います")
    test={k:series(k,rows,args.cpu) for k in TEST}
    scores={k:analyze(rows,v,test) for k,v in picks.items()}
    for k,v in scores.items():print(k,{a:b for a,b in v.items() if a!="table"})
    full={**panel,**test}
    count={n:sum(len(s) for s in q["scores"]) for n,q in full.items()}
    cuts={n:sum(v is None for s in q["scores"] for v in s.values()) for n,q in full.items()}
    assert sum(count.values())==5628
    if args.report:store("second",dict(order=list(TEST),rows=rows,choice=sha(fixed),players=full,
                                       picks=picks,results=scores,cut=cuts,count=count))


if __name__=="__main__":main()
