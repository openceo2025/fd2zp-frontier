"""リバーシ開始の最速の宣言を、直前の一手から相手に渡さずに済むか。"""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import numpy as np

from .arena import STORE,read,sha,save
from .core import ROOT,TO,rules,ptr
from .evidence import store
from .force import proof_library
from .measure import C
from .train import check_stop,low_priority

DIR=ROOT/"data"/"race"
FIELDS="u end replies ends enough offers example shut answer prevent site".split()
F={k:j for j,k in enumerate(FIELDS)}
SRC=hashlib.sha256(b"".join(p.read_bytes() for p in
      [ROOT/"engine/rules.hpp",ROOT/"proof"/"race.cpp"])).hexdigest()


@lru_cache(maxsize=1)
def library():
    d=proof_library("race",SRC)
    if d.race_width()!=len(FIELDS):raise ValueError("出力列変更")
    i,p=ct.c_int,ct.c_void_p
    d.race.argtypes=[p,p,i,i,p,i,p]
    d.race.restype=i
    return d


def earliest(rule):
    return max(1,rule["hold1"],rule["crown"]*2-4)


def inspect(rule,line):
    m=earliest(rule)
    ru=rules(**rule)
    board=np.zeros(8,np.uint64)
    line=np.ascontiguousarray(line,dtype="<u2")
    if line.ndim!=1:raise ValueError("棋譜")
    out=np.empty((410,len(FIELDS)),np.int32)
    n=library().race(ptr(ru),ptr(line),len(line),m,ptr(out),out.size,ptr(board))
    if n<0:raise ValueError(("不正な手順か設定",n))
    x=out[:n].copy()
    if n and (np.any(x[:,F["offers"]]>x[:,F["enough"]]) or
              np.any(x[:,F["prevent"]]<x[:,F["answer"]])):
        raise ValueError("宣言条件")
    return board,x


def scan(task):
    ru,line=task
    m=earliest(ru)
    b,y=inspect(ru,line[:max(m-2,0)])
    if m>1 and len(y) and (len(line)<m-1 or line[m-2] not in y[:,0]):
        raise ValueError("直前の手")
    if len(y) and ru["crown"]>1:
        b2,z=inspect(dict(ru,crown=1,hold1=m),line[:max(m-2,0)])
        if not np.array_equal(b,b2) or not np.array_equal(y[:,0],z[:,0]) or np.any(z[:,5]<y[:,5]):
            raise ValueError("最低枚数以外の変更")
    else:z=y
    return b,y,z


def match(path,keys,threads):
    check_stop()
    config,x,lines=read(path)
    tasks=[]
    ids=[]
    want=config["rules"]
    for i,(row,line) in enumerate(zip(x,lines,strict=True)):
        name=list(want)[int(row[0])]
        if name not in keys or row[1]!=2:continue
        ids.append(i)
        tasks.append((want[name],line))
    if not ids:raise ValueError("対局なし")
    suffix=hashlib.sha256((" ".join(sorted(keys))+SRC).encode()).hexdigest()[:12]
    cache=DIR/path.parent.name/(path.stem+"-"+suffix+".npz")
    hash_=sha(path)
    if not cache.exists():
        with ThreadPoolExecutor(threads) as pool:
            parts=list(pool.map(scan,tasks))
        b,y,z=zip(*parts)
        bounds=np.cumsum([0]+[len(v) for v in y])
        save(cache,source=hash_,digest=SRC,ids=ids,board=np.stack(b),x=np.concatenate(y),free=np.concatenate(z),bounds=bounds)
        print(path.name,len(ids),int(bounds[-1]),flush=True)
    with np.load(cache,allow_pickle=False) as d:
        if str(d["source"])!=hash_ or str(d["digest"])!=SRC or not np.array_equal(d["ids"],ids):
            raise ValueError("検算や供試局の変更")
        ys,zs,b,idx=d["x"],d["free"],d["board"],d["bounds"]
    for j,i in enumerate(ids):
        name=list(want)[int(x[i,0])]
        p,q=idx[j:j+2]
        yield name,(path.name,i),config,x[i],lines[i],b[j],ys[p:q],zs[p:q]


def flags(y,actual):
    # 解禁後の相手の手で終わる可能性があれば「防いで、さらに自分の番」とは数えない。
    if not len(y):return dict(did_not_reach=True)
    pos=np.flatnonzero(y[:,0]==actual)
    if len(pos)!=1:raise ValueError("手が見つからない")
    a=int(pos[0])
    offer=y[:,F["offers"]]>0
    end=y[:,F["end"]]>0
    block=(~offer)&~end
    safe=y[:,F["prevent"]]>0
    answer=y[:,F["answer"]]>0
    stone=y[:,F["enough"]]>0
    def select(mask):
        return [int(y[j,0]) for j in np.flatnonzero(mask)]
    return dict(did_not_reach=False, prior=len(y),offers=int(offer.sum()),ends=int(end.sum()),
                always=bool(offer.all()),without_royal=bool(stone.all()),any=bool(offer.any()),
                king_denied=bool((stone&~offer).any()),can_block=bool(block.any()),
                can_keep_alive=bool(safe.any()),can_answer=bool(answer.any()),
                was_over=bool(end[a]),allowed=bool(offer[a]),secured=bool(answer[a]),
                missed=bool(offer[a] and block.any()),missed_live=bool(offer[a] and safe.any()),
                missed_secure=bool(offer[a] and answer.any()),
                sites=int(len(np.unique(y[block,F["site"]]))),blocks=select(block),answers=select(answer))


def event(info,m):
    ref,cfg,row,line,b,y,z=info
    actual=0 if m==1 or len(line)<m-1 else int(line[m-2])
    a=flags(y,actual)
    r=flags(z,actual)
    cut=row[C["reason"]]==9
    fired=bool(row[C["phases"]]>1 and row[C["len1"]]==m)
    if fired and not a.get("allowed",False):raise ValueError("権利判定の不一致")
    if len(y) and ((m>1 and len(line)<m-1) or not a["was_over"] and len(line)<m):
        raise ValueError("打ち切り")
    if fired and int(line[m])!=TO:raise ValueError("手順の長さ")
    return dict(ref=ref,seed=cfg["seed"],prefix=line[:max(0,m-2)].tolist(),
                board=b.tobytes().hex(),action=actual,fired=fired,score=None if cut else float(.5+.5*row[3]),
                status=a,relaxed=r)


BOOL="always without_royal any king_denied can_block can_keep_alive can_answer was_over allowed secured missed missed_live missed_secure".split()


def summarize(events,field="status"):
    vals=[r for r in events if not r[field]["did_not_reach"]]
    def record(q):
        v=[r["score"] for r in q if r["score"] is not None]
        return dict(n=len(q),cut=len(q)-len(v),fired=sum(r["fired"] for r in q),
                    black=float(np.mean(v)) if v else None,
                    prefixes=len(set(tuple(r["prefix"]) for r in q)),boards=len(set(r["board"] for r in q)))
    result=dict(all=record(events),reached=record(vals))
    for name in BOOL:
        result[name]=record([r for r in vals if r[field][name]])
    result["exposure_at_random"]=float(np.mean([r[field]["offers"]/r[field]["prior"] for r in vals])) if vals else None
    return result


def evaluate(tag,keys,threads=2):
    parts=defaultdict(list)
    ruleset=None
    sources={}
    library()
    for path in sorted((STORE/tag).glob("*.npz")):
        sources[path.name]=sha(path)
        for key,ref,cfg,x,line,b,y,z in match(path,keys,threads):
            if ruleset is None:ruleset={k:cfg["rules"][k] for k in keys}
            if cfg["rules"][key]!=ruleset[key]:raise ValueError("構成違い")
            data=(ref,cfg,x,line,b,y,z)
            parts[key].append(event(data,earliest(ruleset[key])))
    if set(parts)!=set(keys):raise ValueError("未測定")
    out={}
    for key,events in parts.items():
        m=earliest(ruleset[key])
        actual=summarize(events)
        relaxed=summarize(events,"relaxed")
        changed=sum(not r["status"].get("always",True) and r["relaxed"].get("always",False) for r in events)
        evidence={}
        for typ in ("always","secured","missed_secure","missed_live","king_denied","was_over"):
            sample=next((r for r in events if r["status"].get(typ)),None)
            if sample:evidence[typ]=sample
        by=defaultdict(list)
        for event_ in events:by["-".join(event_["ref"][0].split("-")[:2])].append(event_)
        out[key]=dict(m=m,side="B" if m%2 else "W",rule=ruleset[key],actual=actual,relaxed=relaxed,
                      exposed_by_relaxation=changed,evidence=evidence,
                      groups={g:summarize(r) for g,r in by.items()})
    return dict(tag=tag,source=sources,engine=SRC,rows=out)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--threads",type=int,default=2,choices=range(1,5))
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    info=evaluate(o.tag,o.keys,o.threads)
    for k,r in info["rows"].items():
        a=r["actual"]
        print(k,r["m"],r["side"],*(a[q]["n"] for q in ("all","reached","always","can_answer","allowed","missed","missed_secure")),
              "fired",a["all"]["fired"],"relaxed",r["relaxed"]["always"]["n"])
    if o.report:store("race-"+o.tag,info)


if __name__=="__main__":
    main()
