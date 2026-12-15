"""同じ序盤を別のAIで続ける。手順の集中と、先手得点率の動きを分ける。"""
import argparse
from collections import Counter,defaultdict
import hashlib
import json
from pathlib import Path
import re
import time

import numpy as np

from .arena import STORE,VERSIONS,read,save,pack,prepare,sha,verify
from .core import ROOT,KEEP,lib,rules
from .cpuarena import CpuRunner
from .debut import notation,NAMES
from .evidence import files,store
from .measure import C
from .net import fast,load
from .pressure import WEIGHTS
from .train import check_stop,low_priority

DEST=ROOT/"data"/"repertoire"
RULES=("v13","wave")
LEVELS=(1,5,8)
GROUPS=("0-0","1-1")
SALT=715433
COUNT=160


def fragment(line,n):
    """n手目の宣言を含める。n=0 なら終局まで。"""
    count=0
    for i,t in enumerate(line):
        if t<KEEP:
            if count and count==n:
                return tuple(map(int,line[:i]))
            count+=1
    return tuple(map(int,line))


def text(seq):
    tokens=[]
    for m in seq:
        if m<KEEP:
            tokens.append([m])
        else:
            if not tokens or len(tokens[-1])>1:
                raise ValueError("宣言の順序")
            tokens[-1].append(m)
    return " ".join(notation(q) for q in tokens)


def diversity(rows,n):
    a=Counter(fragment(line,n) for line,_ in rows)
    size=sum(a.values())
    if size<2:
        raise ValueError("2局以上")
    common=a.most_common(1)[0]
    top=[score for line,score in rows if fragment(line,n)==common[0]]
    matches=sum(c*(c-1) for c in a.values())
    completed=[v for v in top if v is not None]
    return dict(n=size,distinct=len(a),top=common[1],prob=common[1]/size,
                first=text(common[0]) if n else None,early=sum(sum(v<KEEP for v in k)<n for k in a.elements()),
                score=float(np.mean(completed)) if completed else None,cut=len(top)-len(completed),
                identical=matches/(size*(size-1)))


def load_source(tag,keys,groups=None):
    plan=None
    rows=defaultdict(list)
    for p in sorted((STORE/tag).glob("*.npz")):
        g="-".join(p.stem.split("-")[:2])
        if groups and g not in groups:
            continue
        cfg,x,lines=read(p)
        if plan is None:
            plan=cfg["rules"]
        elif cfg["rules"]!=plan or list(cfg["rules"])!=list(plan):
            raise ValueError("案の取り違え")
        order=list(plan)
        for index,(r,raw) in enumerate(zip(x,lines)):
            key=order[int(r[0])]
            if key not in keys:
                continue
            result=None if r[4]==9 else (float(r[3])+1)/2
            digest=hashlib.sha256(f"deck-{SALT}-{p.stem}-{int(r[C['uid']])}".encode()).hexdigest()
            rows[(key,g,int(r[1]))].append((digest,raw.tolist(),result))
    if not plan or any(k not in plan for k in keys):
        raise ValueError("対局がありません")
    return {k:plan[k] for k in keys},rows


def describe(tag,keys):
    _,source=load_source(tag,keys)
    out={}
    for (key,g,mode),items in source.items():
        rows=[(line,score) for _,line,score in items]
        record={str(n):diversity(rows,n) for n in (1,3,5,8,0)}
        out.setdefault(key,{}).setdefault(g,{})[NAMES[mode]]=record
    return dict(files=files(STORE/tag),results=out)


def design():
    plan,raw=load_source("pure",RULES,GROUPS)
    selected=[]
    for k in RULES:
        for m in range(3):
            for g in GROUPS:
                items=raw[k,g,m]
                if len(items)!=600 or len(set(d for d,_,_ in items))!=600:
                    raise ValueError("出典の件数")
                for i,(digest,line,score) in enumerate(sorted(items)[:COUNT]):
                    if score is None or sum(a<KEEP for a in line)<=max(LEVELS):
                        raise ValueError("終局済み対局")
                    selected.append(dict(i=i,key=k,start=m,src=g,digest=digest,score=score,
                                         prefix=fragment(line,max(LEVELS))))
    selected.sort(key=lambda r:(r["i"],r["key"],r["start"],r["src"]))
    return plan,selected


def tasklist(selected):
    rows=[]
    for r in selected:
        for d in LEVELS:
            salt=1+(r["i"]*len(RULES)+RULES.index(r["key"]))*3+r["start"]
            rows.append(dict(**r,depth=d,salt=salt,line=fragment(r["prefix"],d)))
    return rows

def run(spec,items,net):
    cfg=spec["common"]
    n=len(items)
    arrays={k:rules(**v) for k,v in cfg["plan"].items()}
    for p in arrays.values():
        p[23]=VERSIONS["cycle-2"]
    jobs=[(arrays[q["key"]],j,q["start"],q["i"]%2) for j,q in enumerate(items)]
    seed=cfg["seed"]
    cpu=CpuRunner(min(n,192),cfg["cpu"],seed)
    lib.fr_research(cpu.h,seed)
    cpu.config(sims=cfg["sims"],m=16,noise_plies=16,noise=1,consult=0,judge=0,keep=1,nets=(0,0),max_ply=0)
    cpu.jobs(jobs,loop=False)
    cpu.prefixes([item["line"] for item in items],[item["salt"] for item in items],[-1]*n)
    table=cpu.run_all([net],log=180)
    table[:,C["judged"]]=np.nan
    order=np.argsort(table[:,C["job"]])
    x=table[order]
    lines=[cpu.line(int(k)) for k in order]
    if len(x)!=n or not np.array_equal(x[:,C["job"]],np.arange(n)):
        raise ValueError("対局の抜け")
    for v,q,line in zip(x,items,lines):
        if v[1]!=q["start"] or v[2]!=q["i"]%2 or tuple(line[:len(q["line"])])!=q["line"]:
            raise ValueError("開始位置が違います")
        verify(cfg["plan"][q["key"]],v,line)
    return dict(x=x,evals=cpu.evals,**pack(lines))


def execute(plan,items,model,args):
    path=ROOT/"models"/(WEIGHTS[model]+".pt")
    common=dict(plan=plan,model=model,checksum=sha(path),dll=Path(lib._name).name,cpu=args.cpu,
                source=files(STORE/"pure"),seed=SALT,sims=8,features="cycle-2")
    out=DEST/model
    net=None
    tic=time.time()
    answers=[]
    chunk=180
    for j in range(0,len(items),chunk):
        check_stop()
        batch=items[j:j+chunk]
        spec=dict(common=common,index=j,n=len(batch),
                  sample=hashlib.sha256(json.dumps(batch,sort_keys=True).encode()).hexdigest())
        dst=out/f"{j:05d}.npz"
        if not dst.exists():
            if args.verify:
                raise ValueError(("欠番",j))
            if net is None:
                net=fast(load(path,"cpu")[0],False)
            save(dst,cfg=json.dumps(spec),**run(spec,batch,net))
        original,x,lines=read(dst)
        if original!=spec or len(lines)!=len(batch) or len(x)!=len(batch):
            raise ValueError("異なる対局")
        for q,row,line in zip(batch,x,lines):
            if tuple(line[:len(q["line"])])!=q["line"] or row[1]!=q["start"]:
                raise ValueError("取り違え")
            if args.verify:
                verify(plan[q["key"]],row,line)
            answers.append(None if row[4]==9 else (float(row[3])+1)/2)
        print(model,len(answers),len(items),round(time.time()-tic,1),flush=True)
        if args.smoke:
            return None,answers
    return dict(protocol=common,files=files(out)),answers


def interval(values):
    n=len(values)
    if n<2:
        return dict(n=n)
    m=float(np.mean(values))
    z=1.96*float(np.std(values,ddof=1))/n**.5
    return dict(n=n,value=m,low=m-z,high=m+z)


def analyze(items,answers):
    if any(len(row)!=len(items) for row in answers.values()):
        raise ValueError("局数が不足しています")
    groups=defaultdict(lambda:defaultdict(dict))
    for j,q in enumerate(items):
        v=groups[q["key"],q["start"],q["depth"]][q["i"]]
        if q["src"] in v:
            raise ValueError("重複")
        v[q["src"]]=[a[j] for a in answers.values()]
    out={}
    for (key,start,d),rows in groups.items():
        a=np.array([[r[s] for s in GROUPS] for r in rows.values()],float)
        finite=a[np.isfinite(a).all(axis=(1,2))]
        if len(finite)<2:
            raise ValueError("完走不足")
        delta=finite[:,0]-finite[:,1]
        avg=interval(delta.mean(axis=1))
        trend=delta.mean(axis=0)
        stable=bool(min(trend)>0 or max(trend)<0)
        interesting=stable and abs(avg["value"])>=.05 and (avg["low"]>0 or avg["high"]<0)
        value=dict(pairs=len(a),missing=int(len(a)-len(finite)),missingGames=int(np.isnan(a).sum()),
                   difference=avg,interaction=interval(delta[:,0]-delta[:,1]),
                   priority=bool(interesting),
                   models={k:dict(a24=interval(finite[:,0,i]),b40=interval(finite[:,1,i]),
                                  diff=interval(delta[:,i])) for i,k in enumerate(answers)})
        out.setdefault(key,{}).setdefault(NAMES[start],{})[str(d)]=value
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    p.add_argument("--smoke",action="store_true")
    p.add_argument("--cpu",type=int,default=2,choices=range(1,5))
    p.add_argument("--describe")
    p.add_argument("--keys",nargs="+",default=list(RULES))
    args=p.parse_args()
    if args.describe:
        low_priority()
        if not re.fullmatch(r"[a-z\d-]+",args.describe):
            raise ValueError("名前")
        doc=describe(args.describe,args.keys)
        for k,g in doc["results"].items():
            for name,records in g.items():
                print(k,name,*[(r["5"]["distinct"],r["5"]["top"]) for r in [records[m] for m in NAMES]])
        if args.report:
            store("repertoire-"+args.describe,doc)
        return
    prepare(args.cpu)
    plan,selected=design()
    items=tasklist(selected)
    runs={}
    answers={}
    for model in WEIGHTS:
        inputs,status=execute(plan,items,model,args)
        if args.smoke:
            return
        runs[model]=inputs
        answers[model]=status
    result=analyze(items,answers)
    for k,v in result.items():
        for mode,row in v.items():
            print(k,mode,[round(z["difference"]["value"]*100,2) for z in row.values()],row["5"]["priority"])
    if args.report:
        store("inherited-pure",dict(n=len(items)*len(WEIGHTS),runs=runs,results=result))


if __name__=="__main__":
    main()
