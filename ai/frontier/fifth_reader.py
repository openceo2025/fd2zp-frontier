"""C++の少数候補探索で初手から5手勝ちを解けるか。解答の枝はWeb版で全応手を検査済み。"""
import argparse
import hashlib
import json

from .core import ONE,GO,KEEP,TO,State,rules,ROOT
from .evidence import store
from .fifth import DIR
from .one_build import plan
from .reader import fingerprint,rank
from .train import check_stop,low_priority

REPORT=ROOT/"reports/frontier-next"
LABELS=("e3","one")


def source():
    t=(DIR/"traces.json").read_text(encoding="utf8").strip()
    proof=hashlib.sha256(t.encode()).hexdigest()
    if proof!=json.loads((REPORT/"fifth-checked.json").read_text(encoding="utf8"))["output"]:
        raise ValueError("検算データが違います")
    return proof,json.loads(t)


def turn(ru,line,depth):
    _,choices=rank(ru,GO,line,depth,6)
    first,after,*_=choices[0]
    if first<0 or after not in (-1,KEEP,TO):raise ValueError("読み手の手")
    return [first,0 if after==TO else None]


def continue_move(s,seq,move,change=None):
    u=s.copy()
    if move not in u.moves():raise ValueError("着手")
    u.apply(move)
    line=seq+[move]
    if u.info()["stage"]==1:
        choice=TO+change if change is not None else KEEP
        if choice not in u.moves():raise ValueError("切り札")
        u.apply(choice)
        line.append(choice)
    elif change is not None:raise ValueError("変えられない")
    return u,line


def complete(source,ru,j,n):
    s=State(GO,ru)
    line=source["prefix"]
    for m in line:
        if m not in s.moves():raise ValueError("履歴")
        s.apply(m)
    owner=s.info()["turn"]
    if "WB"[owner]!=source["actor"]:raise ValueError("手番")
    answers=source["answer"][j]
    if sorted(s.moves())!=sorted(a["a"] for a in answers):raise ValueError("甲の初手")
    pick,to=turn(ru,line,n)
    u,h=continue_move(s,line,pick,to)
    branch=next(t for t in answers if t["a"]==pick)
    result=dict(tag=source["tag"],index=source["index"],label=LABELS[j],n=n,first=pick,
                correct=branch["flags"][0],success=False,steps=[])
    if not result["correct"]:return result
    if to is not None or sorted(u.moves())!=sorted(q[0] for q in branch["line"]):raise ValueError("相手の合法手")
    if not branch["line"] and u.info()["winner"]!=owner:raise ValueError("初手で終局")
    for b,replies in branch["line"]:
        v,l=continue_move(u,h,b)
        if v.info()["stage"]==2:
            if v.info()["winner"]!=owner:raise ValueError("応手で終了")
            continue
        c,x=turn(ru,l,n)
        w,q=continue_move(v,l,c,x)
        ends=[]
        result["steps"].append([b,c,x,ends])
        selected=next((r for move,r in replies if c==move and (0 if r else None)==x),None)
        if selected is None:return result
        if not selected:
            if w.info()["winner"]!=owner:raise ValueError("リバーシ終局")
            continue
        if sorted(w.moves())!=sorted(r[0] for r in selected):raise ValueError("王手への応手")
        for d,*wins in selected:
            a,history=continue_move(w,q,d)
            e,y=turn(ru,history,n)
            f,_=continue_move(a,history,e,y)
            ends.append([d,e])
            if (f.info()["winner"]==owner)!=(e in wins):raise ValueError("詰み")
            if e not in wins:return result
    result["success"]=True
    return result


def summarize(rows):
    by={}
    for key in sorted(set((r["label"],r["n"]) for r in rows)):
        a=[r for r in rows if (r["label"],r["n"])==key]
        if len(set((r["tag"],r["index"]) for r in a))!=len(a):raise ValueError("重複した対局")
        by[str(key)]=dict(n=len(a),first=sum(t["correct"] for t in a),success=sum(t["success"] for t in a))
    return by


def run(report):
    if not ONE:raise ValueError("FRONTIER_ONE=1 が必要です")
    proof,data=source()
    rows=[]
    for j,name in enumerate(("even3","one3")):
        ru=rules(**plan()[name])
        for n in (2,3,5):
            check_stop()
            for q in data:
                if any(x["flags"][0] for x in q["answer"][j]):
                    rows.append(complete(q,ru,j,n))
    print(summarize(rows))
    if report:store("fifth-reader",dict(source=dict(proof=proof,reader=fingerprint()),trials=rows))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    a=p.parse_args()
    low_priority()
    run(a.report)
