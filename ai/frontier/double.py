"""同じリバーシの着手で、今の宣言と温存両方の勝敗を全応手で確定できる短い問題。"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import contextlib
import hashlib
import io
import json
import random

import numpy as np

from .arena import read,STORE
from .core import KEEP,TO,State,rules
from .evidence import store
from .train import check_stop,low_priority
from .trump import F,calculate,fingerprint

TAG,KEY="pure","wave"


def actions(s,block=False):
    """カウンターの宣言も1手に含める。順序の違いで同じ盤になっても省略しない。"""
    for a in map(int,s.moves()):
        t=s.copy()
        t.apply(a)
        if t.info()["stage"]!=1:
            yield [a],t
            continue
        for b in reversed(list(map(int,t.moves()))):
            if block and b!=KEEP:
                continue
            u=t.copy()
            u.apply(b)
            yield [a,b],u


def prove(s,side,d,limit=90):
    """勝つ側の1通りの指し方と相手の全応手。詰みに限らず実際の終局を使う。"""
    i=s.info()
    if i["stage"]==2:
        return [[]] if i["winner"]==side else None
    if d<1 or limit<1:
        return None
    if i["turn"]==side:
        options=[]
        for step,t in actions(s):
            if t.info()["winner"]==side:
                return [step]
            if d>=2 and t.info()["stage"]!=2:
                options.append((len(t.moves()),step,t))
        for _,step,t in sorted(options,key=lambda a:(a[0],a[1])):
            v=prove(t,side,d-1,limit)
            if v:
                return [step+z for z in v]
        return None
    paths=[]
    if len(s.moves())>limit:
        return None
    for step,t in actions(s):
        more=prove(t,side,d-1,limit-len(paths))
        if not more:
            return None
        paths.extend(step+z for z in more)
        if len(paths)>limit:
            return None
    return paths or None


def reply_when_blocked(s,actor):
    # 以降本人の宣言だけを禁じると、相手に1手でも残り3手の勝ちを防げる手があるか。
    def defense(t):
        info=t.info()
        if info["stage"]==2:
            return info["winner"]!=actor
        for _,u in actions(t,True):
            if u.info()["stage"]==2:
                if u.info()["winner"]==actor:
                    return False
                continue
            for _,v in actions(u):
                if v.info()["stage"]==2:
                    if v.info()["winner"]!=actor:
                        break
                elif not any(w.info()["winner"]==actor for _,w in actions(v,True)):
                    break
            else:
                return False
        return True
    for action,t in actions(s):
        if defense(t):
            return action
    raise ValueError("再宣言が不要になっています")


def candidate(job):
    label,r,row,ru,prefix=job
    actor=r["actor"]
    m=int(row[F["move"]])
    line=prefix+[m]
    base=State(r["start"],ru)
    for t in line:
        if t not in base.moves():
            raise ValueError("合法手にない")
        base.apply(t)
    if list(map(int,base.moves()))!=[KEEP,TO] or base.info()["turn"]!=actor:
        raise ValueError("二択の場面ではありません")
    results=[]
    for a in (TO,KEEP):
        t=base.copy()
        t.apply(a)
        win=actor if bool(row[F["a5" if a==TO else "b5"]]) else 1-actor
        tree=prove(t,win,4 if win==actor else 3)
        if not tree:
            return None
        results.append(dict(winner=win,paths=tree))
        if a==KEEP and win==actor:
            results[-1]["refute"]=reply_when_blocked(t,actor)
    history=hashlib.sha256(np.array(line,np.uint16).tobytes()).hexdigest()
    return dict(variant=label,actor=actor,start=r["start"],sample=r["sample"],game=r["game"],
                historical=m==r["actual"],ply=r["ply"],history=history,prefix=line,
                routes=results)


def find(max_replies=12):
    with contextlib.redirect_stdout(io.StringIO()):
        rows=calculate(TAG,KEY,1)
    src={}
    out=[]
    for r in rows:
        stem=r["sample"]
        if stem not in src:
            cfg,_,lines=read(STORE/TAG/(stem+".npz"))
            src[stem]=(rules(**cfg["rules"][KEY]),lines)
        ru,lines=src[stem]
        for v in r["table"]:
            if not v[F["offer"]] or (max_replies is not None and v[F["replies"]]>max_replies):
                continue
            needs=bool(v[F["b5"]] and not v[F["c5"]])
            if v[F["a5"]] and v[F["bLoss"]]:
                label=0
            elif v[F["aLoss"]] and needs:
                label=1
            elif v[F["a3"]] and needs:
                label=2
            else:
                continue
            out.append((label,r,v,ru,lines[r["game"]][:r["token"]].tolist()))
    return out

def assemble(tasks,n):
    entries=[r for r in tasks if r]
    used,sequence=set(),set()
    selected=[]
    count=Counter()
    shuffle=random.Random(789145)
    def size(item):
        return sum(len(r["paths"]) for r in item["routes"])
    def cost(item):
        k=item["variant"]
        size_raw=size(item)
        target=(2,3,5,8,23)[min(i,4)]
        return (abs(size_raw-target), count[k,item["actor"]],count[k,"start",item["start"]],
                not item["historical"], item["history"])
    for i in range(n):
        order=[]
        for group in (1,2,0):
            pool=[r for r in entries if r["variant"]==group and (r["sample"],r["game"]) not in used
                  and tuple(r["prefix"][:-1]) not in sequence]
            if not pool:
                raise ValueError(("問題数が足りません",group,i))
            item=min(pool,key=cost)
            used.add((item["sample"],item["game"]))
            sequence.add(tuple(item["prefix"][:-1]))
            count[group,item["actor"]]+=1
            count[group,"start",item["start"]]+=1
            order.append(item)
        shuffle.shuffle(order)
        selected.extend(order)
    # 後ろの問題だけで答えのパターンが分からないように順番を入れ替える。
    shuffle.shuffle(selected)
    selected.sort(key=lambda r:size(r)//4)
    return selected


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--threads",type=int,default=2,choices=range(1,6))
    p.add_argument("--report",action="store_true")
    p.add_argument("--n",type=int,default=5)
    o=p.parse_args()
    low_priority()
    check_stop()
    jobs=find()
    print("eligible",len(jobs))
    with ThreadPoolExecutor(o.threads) as pool:
        pool_results=list(pool.map(candidate,jobs))
    print("short",Counter(r["variant"] for r in pool_results if r))
    puzzles=assemble(pool_results,o.n)
    for i,r in enumerate(puzzles):
        print(i+1,r["variant"],r["start"],r["actor"],r["ply"],r["historical"],
              [len(p["paths"]) for p in r["routes"]])
    if o.report:
        store("double-"+str(o.n*3)+"-pure-wave",dict(tag=TAG,key=KEY,source=fingerprint(),puzzles=puzzles))


if __name__=="__main__":
    main()
