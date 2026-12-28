"""リバーシ→チェスの全3手詰み機会。応手で囲碁へ変えられる場合は詰みと認定しない。
python -m frontier.force pure v13 wave --report --threads 2
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import ctypes as ct
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import subprocess
import time

import numpy as np

from .arena import read,save,sha,STORE
from .build import VS
from .core import ROOT,rules,ptr,WINDOW,lib as engine
from .debut import notation
from .evidence import files,store
from .train import low_priority,check_stop

DIR=ROOT/"data"/"force"
HEADER=Path(engine._name).parent/"rules.hpp"
KEYS=("decision phase who ply step before opp moves legal static force quiet squares used used_static hit "
      "selected checked chosen answers prev options escape preempt escape_squares").split()
K={name:i for i,name in enumerate(KEYS)}
EXTRA="game winner len1 len2".split()
K.update({v:i+len(KEYS) for i,v in enumerate(EXTRA)})


def fingerprint():
    return hashlib.sha256(b"".join(path.read_bytes() for path in [
        ROOT/"proof/force.cpp",HEADER])).hexdigest()


def proof_library(name,digest,*,replacement=None):
    # 独立の検算用DLL。対局中の探索本体や再開時のハッシュは変更しない。
    src=ROOT/("proof/"+name+".cpp")
    if replacement and not (WINDOW and name in ("regent","guarded")):raise ValueError("検算版の条件")
    if WINDOW:
        if name not in ("reader","force","mate","capture","continuation","fortress","intro","joker",
                        "race","shore","reserve","rights","after","threat","glance","cues","gate","fifth","later","regent","guarded","check_exit","service_escape","service_initiative"):
            raise ValueError("この集計は切り返し版に未対応です "+name)
        data=src.read_bytes()
        if replacement:
            before,after=replacement
            if data.count(before)!=1:raise ValueError("検算の置換箇所")
            data=data.replace(before,after)
        if name=="guarded":
            data=data.replace(b'#include "regent.cpp"',(ROOT/"proof/regent.cpp").read_bytes())
        extra={"reserve":"force.cpp","threat":"after.cpp","fifth":"force.cpp","regent":"force.cpp","guarded":"force.cpp"}.get(name)
        if extra:
            # 別の検算ファイルを経由しているときも同じ規則で構築。
            data=data.replace(f'#include "{extra}"'.encode(),(ROOT/"proof"/extra).read_bytes())
        if data.count(b'../engine/rules.hpp')!=1:
            raise ValueError("切り返し版の参照先")
        out=HEADER.parent/(name+"-"+digest[:12]+".dll")
        if not out.exists():
            # 生成した検算用のソースはエンジン本体のソース一式に混ぜない。
            folder=HEADER.parent/"proof"
            folder.mkdir(exist_ok=True)
            src=folder/(name+"-"+digest[:12]+".cpp")
            src.write_bytes(data.replace(b'../engine/rules.hpp',b'../rules.hpp'))
    else:
        out=DIR/(name+"-"+digest[:12]+".dll")
    out.parent.mkdir(exist_ok=True,parents=True)
    if not out.exists():
        bat=VS/"Auxiliary/Build/vcvars64.bat"
        cmd=(f'"{bat}" >nul && cl /nologo /std:c++20 /O2 /Ob3 /EHsc /MD /utf-8 /arch:AVX2 '
             f'/LD "{src}" /Fe:"{out}" /Fo:"{out.with_suffix(".obj")}"')
        r=subprocess.run(f'cmd /s /c "{cmd}"',cwd=out.parent,capture_output=True,text=True,encoding="cp932",errors="replace")
        if r.returncode:
            raise RuntimeError(r.stdout+r.stderr)
    return ct.CDLL(str(out))


@lru_cache(maxsize=1)
def library():
    dll=proof_library("force",fingerprint())
    if dll.force_width()!=len(KEYS):
        raise ValueError("判定表の形式")
    p=ct.c_void_p
    i=ct.c_int
    dll.scan_forced.argtypes=[p,i,p,i,p,i,i]
    dll.scan_forced.restype=i
    return dll


def scan(rule,start,tokens,full=True):
    if not (rule.dtype==np.float32 and rule.shape==(24,) and rule.flags.c_contiguous):
        raise ValueError("対局の設定")
    if start not in (1,2) or len(tokens)>805:
        raise ValueError("読み取り範囲外")
    line=np.ascontiguousarray(tokens,dtype=np.uint16)
    data=np.zeros((400,len(KEYS)),np.int32)
    n=library().scan_forced(ptr(rule),int(start),ptr(line),len(line),ptr(data),data.size,full)
    if n<0:
        raise ValueError(("対局を追跡できません",n))
    return data[:n].copy()


def process(tag,key,threads,full):
    if not key.isalnum() and not key.replace("-","").replace("_","").isalnum():
        raise ValueError(key)
    library()
    tables=[]
    games=[0,0,0]
    transitions=[0,0,0]
    first_seen=[]
    plan=None
    cut=0
    offset=0
    tick=time.monotonic()
    for path in sorted((STORE/tag).glob("*.npz")):
        check_stop()
        cfg,x,lines=read(path)
        ix=list(cfg["rules"]).index(key)
        if plan is not None and plan!=cfg["rules"][key]:
            raise ValueError("対局条件の混在")
        plan=cfg["rules"][key]
        if plan["again"] or plan["order"]!=1 or plan["changes"]!=2:
            raise ValueError("片方向固定で各人1回の候補専用")
        ru=rules(**plan)
        ids=np.flatnonzero((x[:,0]==ix)&(x[:,1]!=0))
        take=ids[x[ids,4]!=9]
        cut+=len(ids)-len(take)

        for mode in (1,2):
            z=x[take][x[take,1]==mode]
            games[mode]+=len(z)
            transitions[mode]+=int((z[:,7]>=4-mode).sum())
        def call(j):
            row=x[j]
            t=scan(ru,int(row[1]),lines[j],full)
            if not len(t):
                return np.empty((0,len(K)),np.int32)
            extra=np.broadcast_to(np.array([j,row[3],row[9],row[10]],np.int32),(len(t),4))
            return np.column_stack([t,extra])
        cache=DIR/tag/key/(path.stem+"-"+("full" if full else "short")+".npz")
        digest=fingerprint()+sha(path)
        if cache.exists():
            with np.load(cache,allow_pickle=False) as data:
                if str(data["digest"])!=digest:
                    raise ValueError("検算元が異なる "+str(cache))
                block=data["block"]
        else:
            with ThreadPoolExecutor(threads) as pool:
                pieces=list(pool.map(call,take))
            block=np.concatenate(pieces) if pieces else np.empty((0,len(K)),np.int32)
            save(cache,digest=digest,block=block)
        for j in np.flatnonzero(block[:,K["force"]]>0):
            v=block[j]
            game=int(v[K["game"]])
            if len(first_seen)<4 or (len(first_seen)<12 and v[K["quiet"]]):
                first_seen.append(dict(file=path.name,id=game,move=notation([int(v[K["chosen"]])]),
                    ply=int(v[K["ply"]]),check=bool(v[K["checked"]]),answers=int(v[K["answers"]])))
        block[:,K["game"]]+=offset
        offset+=len(x)
        tables.append(block)
        print(key,path.name,len(block),round(time.monotonic()-tick,1),flush=True)
    if not tables:
        raise ValueError("対象データがありません")
    data=np.concatenate(tables)
    report={}
    for phase in (1,2):
        mode=3-phase
        a=data[data[:,K["phase"]]==phase]
        result=describe(a)
        if result["used"]!=transitions[mode]:
            raise ValueError(("実際の移行件数と異なる",result["used"],transitions[mode]))
        result.update(games=games[mode])
        report["start" if phase==1 else "second"]=result
    return dict(rules=plan,cut=cut,results=report,examples=first_seen)


def describe(a):
    def c(k):
        return a[:,K[k]]
    def positions(mask):
        return int(mask.sum())
    def games(mask):
        return len(np.unique(c("game")[mask]))
    def summary(mask):
        return dict(positions=positions(mask),games=games(mask))
    forced=c("force")>0
    loss=(c("winner")*np.where(c("who")==1,1,-1))<0
    chosen=c("hit")>0
    quiet=c("quiet")>0
    prev=c("prev")>0
    attack=(c("selected")>0)&~chosen
    if (chosen&~forced).any() or (quiet&~forced).any():
        raise ValueError("詰み数の矛盾")
    safe=c("escape")>0
    preempt=c("preempt")>0
    return dict(available=summary(c("legal")>0),used=int(c("used").sum()),
        static=summary(c("static")>0),forced=summary(forced),quiet=summary(quiet),
        only_quiet=summary(quiet&(c("force")==c("quiet"))),
        prevented=summary((c("static")>0)&~forced),played=summary(chosen),
        missed=summary(forced&~chosen),lost_despite_chance=summary(forced&loss),
        missed_switch=summary(attack),lost_after_playing=summary(chosen&loss),
        immediate=summary(forced&(c("step")<=15)),late=summary(forced&(c("step")>30)),
        one_square=summary(forced&(c("squares")==1)),
        fewer_discs=summary(forced&(c("before")<c("opp"))),
        forced_actions=int(c("force").sum()),legal_actions=int(c("legal").sum()),
        actual_uses_static=int(c("used_static").sum()),
        defense=dict(previous=summary(prev),prevent_by_staying=summary(prev&safe),
            one_location=summary(prev&(c("escape_squares")==1)),
            only_preempt=summary(prev&~safe&preempt),none=summary(prev&~safe&~preempt)))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--threads",type=int,default=2)
    p.add_argument("--no-defense",action="store_true")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if Path(o.tag).name!=o.tag or not 1<=o.threads<=6:
        p.error("試験名または並列数")
    low_priority()
    d=dict(tag=o.tag,full=not o.no_defense,files=files(STORE/o.tag),source=fingerprint(),variants={})
    for k in o.keys:
        m=process(o.tag,k,o.threads,not o.no_defense)
        d["variants"][k]=m
        for label,b in m["results"].items():
            print(k,label,b["games"],b["used"],b["forced"],b["played"],b["defense"]["previous"])
    name="force-"+o.tag+("-short" if o.no_defense else "")
    if o.report:
        store(name,d)
    else:
        (DIR/(name+".json")).write_text(json.dumps(d,ensure_ascii=False,indent=1),encoding="utf8")


if __name__=="__main__":
    main()
