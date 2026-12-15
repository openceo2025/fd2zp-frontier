"""守りを1マスに絞る手を指し切る。作戦を選ぶ選手と対局する選手を分ける。"""
import argparse
import contextlib
import ctypes as ct
from functools import lru_cache
import hashlib
import io
import json
from pathlib import Path
import re
import time

import numpy as np
import torch

from .arena import STORE, VERSIONS, read,save,pack,prepare,sha,verify
from .core import KEEP,TO,PASS,ROOT,NPL,NGL,State,lib,ptr,rules
from .cpuarena import CpuRunner
from .double import actions
from .evidence import store,files
from .force import proof_library,HEADER
from .measure import C
from .net import fast,load
from .pressure import WEIGHTS,evaluate,facts
from .train import check_stop
from .trump import F,calculate,fingerprint

BASE=ROOT/"data"/"narrow"
RANKER=ROOT/"models/lab/seed-b/s040.pt"


def source():
    return hashlib.sha256(b"".join(path.read_bytes() for path in [
        ROOT/"proof/threat.cpp",ROOT/"proof/after.cpp",HEADER])).hexdigest()


@lru_cache(maxsize=1)
def library():
    dll=proof_library("threat",source())
    p,i=ct.c_void_p,ct.c_int
    dll.reply_loses.argtypes=[p,i,p,i,i]
    dll.reply_loses.restype=i
    return dll


def lost(ru,start,line,side):
    if ru.dtype!=np.float32 or ru.shape!=(24,) or not ru.flags.c_contiguous:
        raise ValueError("形式")
    a=np.ascontiguousarray(line,dtype=np.uint16)
    v=library().reply_loses(ptr(ru),start,ptr(a),len(a),side)
    if v not in (0,1):
        raise ValueError(("応手の検査",v))
    return bool(v)


@torch.inference_mode()
def evaluate_after(net,choices,side):
    """動かした側から見る。反転するのは、手番が相手に移ったときだけ。"""
    seq=[v for _,v in choices]
    a=np.empty((len(seq),NPL),np.uint64)
    g=np.empty((len(seq),NGL),np.float32)
    for i,s in enumerate(seq):
        lib.st_feat(s.h,ptr(a[i]),ptr(g[i]))
    pl=net.planes(torch.from_numpy(a)).float().to(memory_format=torch.channels_last)
    _,_,values=net.trunk(pl,torch.from_numpy(g))
    v=values[:,:3].softmax(1)
    out=(v[:,0]+v[:,1]*.5).numpy()
    for i,s in enumerate(seq):
        x=s.info()
        if x["stage"]==2:
            out[i]=.5 if x["winner"]==2 else float(x["winner"]==side)
        elif x["turn"]!=side:
            out[i]=1-out[i]
    return out


def choose(net,base,ru,r,prefix):
    a=r["table"]
    b,c=a[:,F["safeSites"]],a[:,F["safeSites0"]]
    unforced=(a[:,F["bLoss"]]==0)&(a[:,F["b5"]]==0)
    squeeze=(c>=3)&(b<=1)&unforced
    if not squeeze.any() or np.any(b[squeeze]!=1):
        raise ValueError("1マスにならない")
    actor,mode=r["actor"],r["start"]
    legal={turn[0]:(turn,t) for turn,t in actions(base,True)}
    candidates={j:legal[int(a[j,F["move"]])] for j in np.flatnonzero(unforced)}
    scores=dict(zip(candidates,evaluate_after(net,list(candidates.values()),actor).tolist()))
    order=sorted(candidates,key=lambda j:(-round(scores[j],6),candidates[j][0]))
    selected=next(j for j in order if squeeze[j])
    wider=next((j for j in order if not squeeze[j]),None)
    move,state=candidates[selected]
    if state.info()["stage"]!=0 or state.info()["turn"]==actor:
        raise ValueError("相手の手番ではありません")
    safe=[(v,t)for v,t in actions(state)if not lost(ru,mode,prefix+move+v,actor)]
    positions={v[0]&63 if v[0]!=PASS else 64 for v,t in safe}
    if len(positions)!=1 or len(safe)!=a[selected,F["safe"]]:
        raise ValueError("安全な応手の検査が一致しません")
    reply_scores=evaluate_after(net,safe,1-actor)
    idx=min(range(len(safe)),key=lambda i:(-round(float(reply_scores[i]),6),safe[i][0]))
    if safe[idx][1].info()["stage"]==2:
        raise ValueError("安全な応手だけで終局します")
    branches=dict(D=[],S=move,H=move,R=move+safe[idx][0])
    if wider is not None:
        branches["W"]=candidates[wider][0]
    return dict(branches=branches,safe=[v for v,t in safe],escape=next(iter(positions)),
                base=int(c[selected]),can_change=bool(a[selected,F["offer"]]),
                prior_s=scores[selected],prior_w=scores.get(wider),counts=len(order))


def design(tag,key):
    check_stop()
    library()
    with contextlib.redirect_stdout(io.StringIO()):
        rows=calculate(tag,key,1)
    models,values=evaluate(tag,key,rows)
    seen=set()
    found=[]
    net=fast(load(RANKER,"cpu")[0],False)
    prior=None
    for r,value in zip(rows,values):
        token=r["sample"],r["game"]
        if token in seen:
            continue
        seen.add(token)
        stats=facts(r)
        if not stats["exists"]:
            continue
        check_stop()
        if r["sample"]!=prior:
            prior=r["sample"]
            cfg,_,lines=read(STORE/tag/(prior+".npz"))
            spec=cfg["rules"][key]
            ru=rules(**spec)
            ru[23]=VERSIONS["cycle-1"]
        prefix=lines[r["game"]][:r["token"]].tolist()
        state=State(r["start"],ru)
        for m in prefix:
            state.apply(m)
        item=choose(net,state,ru,r,prefix)
        band="ahead" if min(value)>=.65 else "behind" if max(value)<=.35 else "unclear"
        found.append(dict(**{k:r[k] for k in ("sample","game","step","start","phase","actor")},
                          band=band,prefix=prefix,known=bool(stats["win"]),**item))
    if not found:
        raise ValueError("局面がありません")
    return dict(tag=tag,key=key,models=models,ranker=sha(RANKER),inputs=files(STORE/tag),rule=spec,
                source=source(),original=fingerprint(),records=found)


def plan(tag,key):
    path=BASE/(tag+"-"+key+".json")
    if not path.exists():
        doc=design(tag,key)
        path.parent.mkdir(exist_ok=True,parents=True)
        tmp=path.with_suffix(".pending")
        tmp.write_text(json.dumps(doc,separators=(",",":")),encoding="utf8")
        tmp.replace(path)
    doc=json.loads(path.read_text(encoding="utf8"))
    if (doc["source"]!=source() or doc["inputs"]!=files(STORE/tag) or doc["ranker"]!=sha(RANKER)
            or doc["original"]!=fingerprint()):
        raise ValueError("選定条件が変わりました")
    return path,doc

def verify_policy(ru,r,line,k):
    """選手Aは常に対象者。H・Lは温存期間中に本人が変更していないことも確認。"""
    start=len(r["prefix"])
    step=r["branches"][k]
    if line[:start+len(step)].tolist()!=r["prefix"]+step:
        raise ValueError("開始手順が違います")
    if k in ("H","L"):
        s=State(r["start"],ru)
        for i,m in enumerate(line):
            if (i>=start and m>=TO and s.info()["turn"]==r["actor"]
                    and (k=="H" or s.info()["phasePly"]<31)):
                raise ValueError("宣言をしない側が切りました")
            s.apply(m)


def takes_first(r):
    """着手時点の本人の色を、開始種目で決まる先後へ戻す。"""
    return int(r["actor"]==int(r["start"]!=0))


def run_net(cfg,records,net):
    jobs,salts,policies,prefixes,which=[],[],[],[],[]
    ru=rules(**cfg["rule"])
    ru[23]=VERSIONS["cycle-2"]
    for index,r in enumerate(records):
        salt=index+cfg["offset"]+1
        for k,turn in r["branches"].items():
            jobs.append((ru,len(jobs),r["start"],takes_first(r)))
            salts.append(salt)
            policies.append([4 if k=="H" else 3 if k=="L" else 0,0])
            prefixes.append(r["prefix"]+turn)
            which.append((index,k))
    n=len(jobs)
    player=CpuRunner(min(192,n),cfg["cpu"],cfg["seed"])
    lib.fr_research(player.h,cfg["seed"])
    player.config(sims=cfg["sims"],m=16,noise_plies=0,noise=0,consult=0,judge=0,keep=1,nets=(0,0),max_ply=0)
    player.jobs(jobs,loop=False)
    spec=np.ascontiguousarray(policies,np.int32)
    if not lib.fr_policies(player.h,n,ptr(spec)):
        raise ValueError("宣言の指定ができません")
    player.prefixes(prefixes,salts,[-1]*n)
    table=player.run_all([net],log=180)
    table[:,C["judged"]]=np.nan
    order=np.argsort(table[:,C["job"]])
    x=table[order]
    if not np.array_equal(x[:,C["job"]],np.arange(n)):
        raise ValueError("欠測")
    lines=[player.line(int(k))for k in order]
    for (index,k),row,line in zip(which,x,lines):
        r=records[index]
        if row[1]!=r["start"] or row[2]!=takes_first(r):
            raise ValueError(("手番",row[:3],r["start"],r["actor"]))
        verify_policy(ru,r,line,k)
        verify(cfg["rule"],row,line)
    return dict(x=x,evals=player.evals,**pack(lines))


def replay(tag,key,model,path,d,sims,threads,seed):
    file=ROOT/"models"/(WEIGHTS[model]+".pt")
    root=BASE/f"{tag}-{key}-{model}-{sims}"
    common=dict(rule=d["rule"],prior=sha(path),model=model,sha=sha(file),sims=sims,seed=seed,
                cpu=threads,dll=Path(lib._name).name,features="cycle-2")
    net=None
    tic=time.time()
    answers=[]
    for i in range(0,len(d["records"]),48):
        check_stop()
        batch=d["records"][i:i+48]
        cfg=dict(**common,offset=i,count=len(batch))
        p=root/f"{i:05d}.npz"
        if not p.exists():
            if net is None:
                net=fast(load(file,"cpu")[0],False)
            save(p,cfg=json.dumps(cfg),**run_net(cfg,batch,net))
        src,x,lines=read(p)
        if src!=cfg:
            raise ValueError("対局設定が違います")
        print(model,sims,i,len(x),round(time.time()-tic,1),int((x[:,4]==9).sum()),flush=True)
        j=0
        for r in batch:
            entry={}
            for k,turn in r["branches"].items():
                row,line=x[j],lines[j]
                j+=1
                score=(float(row[C["result"]])*(1 if r["actor"]==1 else -1)+1)*.5
                prior=sum(token<KEEP for token in r["prefix"])
                v=dict(score=score,cut=bool(row[C["reason"]]==9),remaining=int(row[C["plies"]])-prior)
                if k in ("S","H"):
                    z=len(r["prefix"])+len(turn)
                    u=line[z:z+2].tolist()
                    v["safe"]=any(u[:len(a)]==a for a in r["safe"])
                    v["escaped"]=int(u[0]==PASS and r["escape"]==64 or u[0]!=PASS and u[0]&63==r["escape"])
                entry[k]=v
            answers.append(entry)
        if j!=len(x):
            raise ValueError("集計の局数")
    return dict(protocol=common,inputs=files(root),answers=answers)

def interval95(values):
    n=len(values)
    if n<2:
        return dict(n=n,value=float(values[0]) if n else None,low=None,high=None)
    se=float(np.std(values,ddof=1)/np.sqrt(n))
    v=float(np.mean(values))
    return dict(n=n,value=v,low=v-1.959964*se,high=v+1.959964*se)


def summary(records,answers):
    def table(ix):
        result=dict(n=len(ix))
        for left,right in (("S","D"),("S","H"),("S","R"),("S","W"),("R","D")):
            names=left+right
            group=[j for j in ix if right in records[j]["branches"]]
            deltas=[]
            for j in group:
                row=[]
                for games in answers.values():
                    pair=games[j][left],games[j][right]
                    if any(v["cut"] for v in pair):
                        row=[]
                        break
                    row.append(pair[0]["score"]-pair[1]["score"])
                if row:
                    deltas.append(row)
            q=dict(n=len(deltas),missing=len(group)-len(deltas))
            if deltas:
                a=np.array(deltas)
                q["net"]={k:interval95(a[:,i]) for i,k in enumerate(answers)}
                q["avg"]=interval95(a.mean(axis=1))
                q["lower_extreme"]=(float(a.mean(axis=1).sum())-q["missing"])/len(group)
                q["upper_extreme"]=(float(a.mean(axis=1).sum())+q["missing"])/len(group)
            result[names]=q
        for k,games in answers.items():
            rows=[games[i] for i in ix]
            t={}
            for code in "DSHRW":
                v=[r[code] for r in rows if code in r]
                t[code]=dict(n=len(v),score=interval95([x["score"] for x in v if not x["cut"]]),
                             cut=sum(x["cut"] for x in v))
                if code in "SH":
                    t[code].update(safe=sum(x["safe"] for x in v),square=sum(x["escaped"] for x in v))
            result[k]=t
        return result
    out=dict(all=table(range(len(records))))
    for name,p in (("known",lambda r:r["known"]),("unresolved",lambda r:not r["known"]),
                   ("voluntary",lambda r:r["can_change"]),("unavailable",lambda r:not r["can_change"]),
                   ("one",lambda r:r["phase"]==1),("two",lambda r:r["phase"]==2)):
        out[name]=table([i for i,r in enumerate(records) if p(r)])
    for name in ("ahead","unclear","behind"):
        out[name]=table([i for i,r in enumerate(records) if r["band"]==name])
        out[name+"_unresolved"]=table([i for i,r in enumerate(records) if r["band"]==name and not r["known"]])
    pair=out["all"]["SD"]
    out["priority"]=(not pair["missing"] and all(x["value"]>0 for x in pair["net"].values())
                     and pair["avg"]["value"]>=.05 and (pair["avg"]["low"] or 0)>0)
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("key")
    p.add_argument("--sims",type=int,default=8)
    p.add_argument("--seed",type=int,default=2167594)
    p.add_argument("--cpu",type=int,default=2,choices=range(1,5))
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if (not all(re.fullmatch(r"[\w-]+",k) for k in (o.tag,o.key)) or o.sims<1 or o.seed<=0):
        raise ValueError("実験名または探索条件")
    prepare(o.cpu)
    path,d=plan(o.tag,o.key)
    runs={m:replay(o.tag,o.key,m,path,d,o.sims,o.cpu,o.seed) for m in WEIGHTS}
    result=summary(d["records"],{m:v.pop("answers") for m,v in runs.items()})
    print("priority",result["priority"],result["all"]["SD"])
    for k in ("all","known","unresolved","ahead","behind","voluntary"):
        v=result[k]
        print(k,v["n"],*[round(v[code]["avg"]["value"],4) if v[code]["n"] else "-" for code in ("SD","SH","SR","SW","RD")])
    if o.report:
        store(f"narrow-{o.tag}-{o.key}-{o.sims}",dict(inputs=runs,results=result))


if __name__=="__main__":
    main()
