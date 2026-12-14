"""囲碁開始の全局から、リバーシでチェスの3手詰めが初めて生じた手番を数える。"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os

import numpy as np

from .arena import STORE, read, sha
from .balance import moments
from .core import State, ROOT, TO, KEEP, PASS, rules
from .evidence import store
from .measure import C
from .tactics import check, mates
from .train import low_priority

FOLDER=ROOT/"data"/"sight"


def classify(move,changed,answers):
    if move in answers:
        return "found" if changed else "held"
    if move!=PASS and (move&63) in {m&63 for m in answers}:
        return "kind"
    return "square"


def scan(rule,row,line):
    if row[C["start"]]!=1:
        raise ValueError("囲碁開始だけを対象にします")
    s=State(1,rules(**rule))
    turns=won=found=0
    first=None
    for z,m in enumerate(line):
        v=s.info()
        if v["phase"]>2:
            break
        if v["phase"]==2 and v["mode"]==2 and v["stage"]==0:
            turns+=1
            answers=mates(s)
            if answers:
                won+=1
                changed=z+1<len(line) and line[z+1]==TO
                kind=classify(int(m),changed,answers)
                found+=kind=="found"
                if first is None:
                    # 判定を全合法応手で再生し、実際の手の採点とは別に保存する。
                    tree={str(a):{str(r):c for r,c in check(s,a,b).items()} for a,b in answers.items()}
                    t=s.copy()
                    t.apply(next(iter(answers)))
                    forced=KEEP not in t.moves()
                    converted=False
                    if kind=="found":
                        if z+2>=len(line) or str(line[z+2]) not in tree[str(m)]:
                            raise ValueError("実戦の応手が記録にない")
                        converted=z+3<len(line) and int(line[z+3]) in tree[str(m)][str(line[z+2])]
                    sgn=1 if v["turn"]==1 else -1
                    outcome=None if row[C["reason"]]==9 else int(sgn*row[C["result"]])
                    first=dict(token=z,ply=v["ply"]+1,local=v["phasePly"]+1,side=v["turn"],
                               prefix=line[:z].tolist(),history=hashlib.sha256(line[:z].tobytes()).hexdigest(),
                               answers=tree,forced=forced,recorded=int(m),changed=bool(changed),choice=kind,
                               converted=bool(converted),result=outcome)
        s.apply(m)
    return turns,won,found,first


def summarize(rows):
    if not rows:
        return dict(games=0)
    t=np.array([r["turns"] for r in rows])
    cases=[r["first"] for r in rows if r["first"] is not None]
    missed=[v for v in cases if v["choice"]!="found"]
    unique=len({v["history"] for v in cases})
    return dict(games=len(rows),cuts=sum(int(v["cut"]) for v in rows),reached=int((t>0).sum()),
                turns=int(t.sum()),winning_turns=sum(r["won"] for r in rows),found_turns=sum(r["found"] for r in rows),
                games_with_mate=len(cases),unique=unique,
                rate=moments([r["first"] is not None for r in rows]),
                if_reached=moments([r["first"] is not None for r in rows if r["turns"]]),
                hits=moments([v["choice"]=="found" for v in cases]),
                finished=moments([v["converted"] for v in cases]),
                choices=dict(Counter(v["choice"] for v in cases)),forced=sum(int(v["forced"]) for v in cases),
                only_one=sum(len(v["answers"])==1 for v in cases),
                max_min_replies=max((min(map(len,v["answers"].values())) for v in cases),default=None),
                after_miss=dict(Counter(str(v["result"]) for v in missed)),
                missed_lost=sum(v["result"]==-1 for v in missed),
                missed_lost_per_game=moments([r["first"] is not None and r["first"]["choice"]!="found" and
                                             r["first"]["result"]==-1 for r in rows if not r["cut"]]))


def collect(tag,key,threads):
    rows=[]
    manifest=[]
    rule=None
    paths=sorted((STORE/tag).glob("*.npz"))
    if not paths:
        raise ValueError("対局がありません")
    with ThreadPoolExecutor(threads) as pool:
        for path in paths:
            cfg,x,lines=read(path)
            cfg_rule=cfg["rules"][key]
            if rule is not None and cfg_rule!=rule:
                raise ValueError("異なる案です")
            if cfg_rule.get("again") or cfg_rule["order"]!=1:
                raise ValueError("適用範囲は正順、交互着手です")
            rule=cfg_rule
            mask=(x[:,0]==list(cfg["rules"]).index(key))&(x[:,C["start"]]==1)
            indices=np.flatnonzero(mask)
            if len(indices)!=cfg["n"]:
                raise ValueError("開始別の数が一致しません")
            def one(j):
                row=x[j]
                turns,won,found,first=scan(rule,row,lines[j])
                if first:
                    actor_is_a=bool((first["side"]==1)==bool(row[C["a_first"]]))
                    first["model"]=cfg["nets"][0 if actor_is_a else -1]
                return dict(file=path.name,uid=int(row[C["uid"]]),cut=bool(row[C["reason"]]==9),
                            turns=turns,won=won,found=found,first=first)
            rows.extend(pool.map(one,indices))
            manifest.append(dict(file=path.name,n=cfg["n"],sha256=sha(path),nets=cfg["nets"],sims=cfg["sims"],
                                 pro=cfg["pro"],consult=cfg["consult"]))
            print(path.name,len(rows),sum(r["won"] for r in rows),flush=True)
    folder=FOLDER/tag
    folder.mkdir(exist_ok=True,parents=True)
    path=folder/(key+".json")
    payload=dict(tag=tag,key=key,rule=rule,files=manifest,cases=[dict(file=v["file"],uid=v["uid"],**v["first"])
                          for v in rows if v["first"] is not None])
    tmp=path.with_suffix(".pending")
    tmp.write_text(json.dumps(payload,separators=(",",":"),allow_nan=False),encoding="utf8")
    os.replace(tmp,path)
    keys={m["file"]:",".join(m["nets"]) for m in manifest}
    groups={k:summarize([r for r in rows if keys[r["file"]]==k]) for k in dict.fromkeys(keys.values())}
    return dict(tag=tag,key=key,rule=rule,files=manifest,trees=sha(path),total=summarize(rows),groups=groups)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--n",type=int,help="各案の予定局数（囲碁開始のみ）")
    p.add_argument("--threads",type=int,default=3)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    out={}
    if o.report and not o.n:
        p.error("確定集計には予定局数が必要です")
    for k in o.keys:
        a=collect(o.tag,k,o.threads)
        d=a["total"]
        if o.n and d["games"]!=o.n:
            raise ValueError("予定局数が揃っていません")
        out[k]=a
        print(k,d["games"],d["reached"],d["games_with_mate"],d["choices"],d["after_miss"])
    if o.report:
        store("sight-"+o.tag,out)


if __name__=="__main__":
    main()
