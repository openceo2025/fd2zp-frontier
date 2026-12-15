"""証明用と対局用の王の選択が一致するか、TypeScript の検証棋譜から確かめる。"""
import argparse
from collections import Counter
import hashlib
import json

from .core import ROOT, State, TWIN, GO, REV, CHESS, KEEP, TO, rules, lib
from .evidence import store
from .train import check_stop,low_priority
from .twin_build import plan

ALT=TO+3


def apply(s,m):
    if m not in s.moves():raise ValueError(("手順",s.info(),int(m)))
    s.apply(m)


def check(s,x):
    info=s.info()
    if info["mode"]!=CHESS or info["stage"]!=0:raise ValueError("チェス")
    b=s.board()
    if {"W":b.index("K"),"B":b.index("k")}!=x["k"]:raise ValueError("王の継承")
    if b.count("k")!=1 or b.count("K")!=1:raise ValueError("王の枚数")
    moves=s.moves().tolist()
    matches={}
    wins={d:set(m) for d,*m in x["wins"]}
    if wins and set(moves)!=set(wins):raise ValueError("応手")
    lose=[]
    for d in moves:
        t=s.copy()
        t.apply(d)
        if t.info()["reason"]==2:lose.append(d)
        if d in wins or d==x["refute"]:
            after=set()
            for m in t.moves():
                u=t.copy()
                u.apply(m)
                if u.info()["reason"]==2:after.add(int(m))
            if wins.get(d,set())!=after:raise ValueError(("即詰み",d,after))
            matches[d]=len(after)
    if not wins and x["refute"] not in moves:raise ValueError("逃れ")
    if set(lose)!=set(x["lose"]):raise ValueError("相手の即詰み")
    return len(moves),sum(matches.values())


def effect(c):
    old,new=c["normal"],c["second"]
    score=lambda x:2 if x["wins"] else 0 if x["lose"] else 1
    a,b=score(old),score(new)
    if a==b or old["lose"] and old["wins"] or new["lose"] and new["wins"]:raise ValueError("変化")
    return str(a)+"-"+str(b)


def run(report=False):
    if not TWIN:raise ValueError("FRONTIER_TWIN=1")
    ref=json.loads((ROOT/"reports/frontier-next/regent-checked.json").read_text(encoding="utf8"))
    def read(file,key):
        text=(ROOT/("data/regent/"+file+".json")).read_text(encoding="utf8").strip()
        if hashlib.sha256(text.encode()).hexdigest()!=ref[key]:raise ValueError(file)
        return json.loads(text)
    examples=read("guard-both","input")
    rows=read("checked","output")
    if len(rows)!=ref["n"] or len(examples)!=len(rows):raise ValueError("件数")
    counts=Counter()
    transition={"changed":Counter(),"same":Counter()}
    individual=[]
    for item,row in zip(examples,rows):
        check_stop()
        if row["tag"]!=item["tag"] or row["index"]!=item["index"]:raise ValueError("入口")
        root=State(GO,rules(**plan()["plus3-q"]))
        for m in item["prefix"]:apply(root,m)
        actor=row["actor"]
        other="B" if actor=="W" else "W"
        if root.info()["mode"]!=REV or root.info()["turn"]!=(actor=="B"):raise ValueError("手番")
        choices={tuple(c["moves"]):c for c in row["choices"]}
        tally=Counter()
        for a in root.moves():
            first=root.copy()
            first.apply(a)
            counts["first"]+=1
            for b in first.moves():
                second=first.copy()
                second.apply(b)
                counts["second"]+=1
                for m in second.moves():
                    s=second.copy()
                    s.apply(m)
                    counts["third"]+=1
                    if s.info()["stage"]!=1:continue
                    declarations=s.moves().tolist()
                    counts["offered"]+=1
                    if declarations==[KEEP,TO]:continue
                    if declarations!=[KEEP,TO,ALT]:raise ValueError(("宣言候補",declarations))
                    counts["choice"]+=1
                    c=choices.pop((int(a),int(b),int(m)),None)
                    if c is None:continue
                    for move,which in [(TO,"normal"),(ALT,"second")]:
                        y=s.copy()
                        y.apply(move)
                        d,q=check(y,c[which])
                        counts["verified"]+=1
                        counts["responses"]+=d
                        counts["mates"]+=q
                    if c["normal"]["k"][actor]==c["second"]["k"][actor]:raise ValueError("自王")
                    key="changed" if c["normal"]["k"][other]!=c["second"]["k"][other] else "same"
                    transition[key][effect(c)]+=1
                    tally[key+"-"+effect(c)]+=1
        if choices:raise ValueError(("未検証",len(choices)))
        individual.append(dict(tag=row["tag"],key=item["key"],index=row["index"],tally=tally))
        print(row["tag"],row["index"],counts["verified"],flush=True)
    for k in ("first","second","third","offered","choice"):
        if counts[k]!=ref["totals"][k]:raise ValueError((k,counts[k]))
    print(counts,transition)
    if report:store("twin-proof",dict(input=ref,engine=lib._name.split("\\")[-1],totals=counts,
                                       byKing=transition,entrances=individual))
    return counts,transition


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    low_priority()
    run(p.parse_args().report)
