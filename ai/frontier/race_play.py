"""先に切れる手を指すことと、そこで実際に切ることを分けて指し直す。"""
import argparse
import hashlib
import json
from pathlib import Path
import numpy as np

from .arena import STORE,VERSIONS,prepare,read,save,sha,verify
from .balance import clustered_moments
from .core import ROOT,REV,KEEP,TO,State,rules,lib
from .double import actions
from .evidence import files,store
from .measure import C
from .narrow import evaluate_after,RANKER,run_net,verify_policy
from .net import fast,load
from .pressure import WEIGHTS
from .race import F,SRC,earliest,flags,match
from .train import check_stop

DEST=ROOT/"data"/"race-play"
SEED=274827
NAMES="ODSLUW"


def think(net,options,player):
    if not options:raise ValueError("候補の不足")
    values=evaluate_after(net,options,player)
    if not np.all(np.isfinite(values)):raise ValueError("不正な評価")
    return [u for u,_ in sorted(zip([k for k,_ in options],values),
                                 key=lambda item:(-round(float(item[1]),6),item[0]))]


def before(ru,line):
    s=State(REV,ru)
    for t in line:
        if t not in s.moves():raise ValueError("違法手")
        s.apply(t)
    return s


def plan(tag,key,net):
    rows=[]
    rule=None
    for path in sorted((STORE/tag).glob("*.npz")):
        for _,ref,cfg,_,line,board,y,_ in match(path,[key],2):
            if rule is None:
                rule=cfg["rules"][key]
                ru=rules(**rule)
                ru[23]=VERSIONS["cycle-1"]
                m=earliest(rule)
                if m<2:raise ValueError("直前手なし")
            if cfg["rules"][key]!=rule:raise ValueError("条件が異なります")
            if not len(y):continue
            actual=int(line[m-2])
            f=flags(y,actual)
            if not f["missed_secure"]:continue
            prefix=line[:m-2].tolist()
            s=before(ru,prefix)
            actor=s.info()["turn"]
            permitted=set(int(v) for v in y[y[:,F["offers"]]>0,0])
            candidates=set(f["answers"])
            options=list(actions(s))
            if (len(options)!=len(y) or any(len(u)!=1 for u,t in options)
                    or {u[0] for u,t in options}!=set(y[:,0])):
                raise ValueError("直前手の条件不一致")
            ranked=think(net,options,actor)
            secured=next(u for u in ranked if u[0] in candidates)
            exposed=next(u for u in ranked if u[0] in permitted)
            rows.append(dict(start=REV,actor=actor,board=board.tobytes().hex(),ref=list(ref),
                             prefix=prefix,branches=dict(O=[actual],D=[],S=secured,L=exposed)))
    if not rows or tag=="pure" and key=="wave" and len(rows)!=214:
        raise ValueError("計画と件数が異なります")
    return rule,rows


def follow(rule,records,after,net):
    ru=rules(**rule)
    ru[23]=VERSIONS["cycle-1"]
    rows=[]
    for r,v in zip(records,after,strict=True):
        prefix=r["prefix"]+r["branches"]["S"]+[v]
        s=before(ru,prefix)
        if s.info()["stage"]!=0 or s.info()["turn"]!=r["actor"]:
            raise ValueError("手番ではありません")
        options=[(u,t) for u,t in actions(s) if u[-1]==TO]
        use=think(net,options,r["actor"])[0]
        t=s.copy()
        t.apply(use[0])
        if KEEP not in t.moves():raise ValueError("変更必須")
        rows.append(dict(r,prefix=prefix,branches=dict(U=use,W=[use[0],KEEP])))
    return rows


def roundtrip(home,spec,rows,model,labels,verify_only):
    dest=home/("{}-{}.npz".format(spec["offset"],labels))
    digest=hashlib.sha256(json.dumps(rows,sort_keys=True).encode()).hexdigest()
    cfg=dict(spec,sample=digest)
    if not dest.exists():
        if verify_only:raise ValueError(("欠番",dest))
        save(dest,cfg=json.dumps(cfg),**run_net(cfg,rows,model))
    original,x,lines=read(dest)
    if original!=cfg or len(x)!=len(rows)*len(labels):raise ValueError("記録の取り違え")
    points=[]
    replies=[]
    first=[]
    for j,(v,line) in enumerate(zip(x,lines,strict=True)):
        r=rows[j//len(labels)]
        key=labels[j%len(labels)]
        if (key!=list(r["branches"])[j%len(labels)] or v[C["job"]]!=j or
                v[C["start"]]!=REV or v[C["a_first"]]!=r["actor"]):
            raise ValueError("順序が違います")
        verify(cfg["rule"],v,line)
        verify_policy(rules(**cfg["rule"]),r,line,key)
        sign=1 if r["actor"] else -1
        points.append(None if v[C["reason"]]==9 else .5+.5*sign*float(v[C["result"]]))
        if labels=="ODSL":
            z=len(r["prefix"])
            fire=int(v[C["phases"]]>1 and v[C["len1"]]==z+2)
            next_=int(v[C["phases"]]>1 and v[C["len1"]]==z+3)
            first.append([fire,next_])
            if key=="S":
                if fire or len(line)<=z+2 or line[z+2]>=KEEP:
                    raise ValueError("先回りできませんでした")
                replies.append(int(line[z+1]))
    return np.array(points,float).reshape(len(rows),len(labels)),replies,first


def compete(home,common,items,ranker,model,verify_only):
    path=ROOT/"models"/(WEIGHTS[model]+".pt")
    spec=dict(**common,model=model,sha=sha(path))
    folder=home/model
    net=None if verify_only else fast(load(path,"cpu")[0],False)
    parts=[]
    fired=[]
    for i in range(0,len(items),32):
        check_stop()
        r=items[i:i+32]
        cfg=dict(**spec,offset=i)
        base,v,choice=roundtrip(folder,cfg,r,net,"ODSL",verify_only)
        alt=follow(spec["rule"],r,v,ranker)
        compare,_,_=roundtrip(folder,cfg,alt,net,"UW",verify_only)
        parts.append(np.column_stack((base,compare)))
        fired.extend(choice)
        print(model,i+len(r),len(items),flush=True)
    return (np.concatenate(parts),np.array(fired).reshape(len(items),4,2),
            dict(model=model,sha=spec["sha"],files=files(folder)))


def analyze(scores,decisions,group):
    scores=np.asarray(scores,float)
    if scores.shape!=(len(group),2,6) or decisions.shape!=(len(group),2,4,2):
        raise ValueError("2系統と6枝を合わせてください")
    ok=np.isfinite(scores).all(axis=(1,2))
    if ok.sum()<2:raise ValueError("完走不足")
    group=np.asarray(group)[ok]
    summary={}
    for a,b in ["SO","SL","UW","SD","LO","US","WS"]:
        x=scores[:,:,NAMES.index(a)]
        y=scores[:,:,NAMES.index(b)]
        diff=(x-y)[ok]
        value=clustered_moments(diff.mean(axis=1),group)
        stable=bool(np.all(diff.mean(axis=0)>0) or np.all(diff.mean(axis=0)<0))
        if not value.get("se") and value.get("lo") is None:
            raise ValueError("独立な盤が不足")
        summary[a+"-"+b]=dict(**value,models=diff.mean(axis=0).tolist(),
            priority=stable and abs(value["value"])>=.05 and (value["lo"]>0 or value["hi"]<0),
            low=float((np.nan_to_num(x,nan=0)-np.nan_to_num(y,nan=1)).mean()),
            high=float((np.nan_to_num(x,nan=1)-np.nan_to_num(y,nan=0)).mean()))
    return dict(names=NAMES,n=len(scores),models=list(WEIGHTS),games=scores.size,
                cut=int((~np.isfinite(scores)).sum()),complete=int(ok.sum()),
                by_model=scores[ok].mean(axis=0).tolist(),points=scores[ok].mean(axis=(0,1)).tolist(),
                first=decisions.mean(axis=(0,1)).tolist(),paired=summary)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("key")
    p.add_argument("--cpu",type=int,default=2,choices=range(1,5))
    p.add_argument("--sims",type=int,default=8,choices=(8,16,32,64))
    p.add_argument("--smoke",action="store_true")
    p.add_argument("--verify",action="store_true")
    p.add_argument("--report",action="store_true")
    a=p.parse_args()
    prepare(a.cpu)
    ranker=fast(load(RANKER,"cpu")[0],False)
    rule,items=plan(a.tag,a.key,ranker)
    label=f"{a.tag}-{a.key}-{a.sims}"
    if a.smoke:
        items=items[:4]
        label+="-smoke"
    home=DEST/label
    spec=dict(tag=a.tag,key=a.key,rule=rule,seed=SEED,cpu=a.cpu,sims=a.sims,
              dll=Path(lib._name).name,ranker=sha(RANKER),source=files(STORE/a.tag),proof=SRC)
    x,d,f=zip(*(compete(home,spec,items,ranker,k,a.verify) for k in WEIGHTS))
    summary=analyze(np.stack(x,1),np.stack(d,1),[r["board"] for r in items])
    print(summary["points"],summary["first"])
    print([(k,round(100*v["value"],2)) for k,v in summary["paired"].items()])
    if a.report and not a.smoke:store("race-play-"+label,dict(plan=spec,files=f,summary=summary))


if __name__=="__main__":
    main()
