"""配信中の2系統の素のブラウザ対局をC++で復元し、全合法手での3手詰みを点検。"""
import argparse
import hashlib

import numpy as np

from .arena import V13
from .core import State, KEEP, TO, REASONS, rules
from .evidence import read, store, REPORT
from .force import scan, K, fingerprint

MODES=("chess","go","reversi")


def lineage(trial):
    if trial["id"]!="frontier-b1":
        raise ValueError("対象外の対局版")
    return rules(**dict(V13,limit2=0,crown=trial["chessMinimum"],nocheck=int(trial["bothSafe"]),
                        heirs=int(trial["natural"]),hold1=trial["firstFrom"],hold2=trial["secondFrom"],
                        spark=trial["earlyFlip"],response=trial["earlyResponse"],komi=trial["komi"],
                        safe=1+trial["reversiPoints"]))


def trace(ru,row,start):
    mode=row["start"]
    if mode!=start["start"] or row["seat"] not in (0,1):
        raise ValueError("序盤の対応")
    game=State(mode,ru)
    line=[]
    for move,to in start["turns"]+row["line"]:
        if game.info()["stage"]!=0 or move not in game.moves():
            raise ValueError("着手の相違")
        game.apply(move)
        line.append(move)
        if game.info()["stage"]==1:
            code=KEEP if to is None else TO+to
            if code not in game.moves():
                raise ValueError("選択肢が不一致")
            game.apply(code)
            line.append(code)
        elif to is not None:
            raise ValueError("宣言不可")
    state=game.info()
    who=state["winner"]
    score=None if who<0 else .5 if who==2 else int(who==(state["first"]^row["seat"]))
    if (row["ply"]!=state["ply"] or MODES[state["mode"]]!=row["end"] or score!=row["score"]
            or (REASONS[state["reason"]] if score is not None else "cut")!=row["reason"]):
        raise ValueError(("異なる終局",row["i"],state))
    if score is None:
        raise ValueError("完走の対局が必要")
    data=scan(ru,mode,line,True) if mode else []
    chances=[]
    for v in data:
        if not v[K["force"]] or v[K["ply"]]<=len(start["turns"]):
            continue
        entry={k:int(v[K[k]]) for k in ("ply","phase","step","who","legal","force","squares",
               "chosen","checked","answers","selected","used","hit","prev","options","escape","escape_squares","preempt")}
        entry["actor"]=entry["who"]^state["first"]^row["seat"]
        entry["converted"]=bool(entry["hit"] and who==entry["who"] and state["reason"]==2
                                and state["ply"]==entry["ply"]+2)
        chances.append(entry)
    return dict(i=row["i"],seat=row["seat"],start=mode,score=score,
                first=score if row["seat"]==0 else 1-score,end=row["end"],reason=row["reason"],
                ply=row["ply"],chances=chances)


def panel(items):
    a={}
    for r in items:
        a.setdefault(r["i"],{})[r["seat"]]=r
    if 2*len(a)!=len(items) or any(len(pair)!=2 for pair in a.values()):
        raise ValueError("対応のない対局")
    def metric(k):
        z=np.array([sum(x[k] for x in pair.values())/2 for pair in a.values()])
        return dict(mean=float(z.mean()),se=float(z.std(ddof=1)/np.sqrt(len(z))) if len(z)>1 else None)
    result=dict(n=len(items),pairs=len(a),a50=metric("score"),first=metric("first"),agents=[])
    for actor in (0,1):
        rows=[(r,[x for x in r["chances"] if x["actor"]==actor]) for r in items]
        def count(predicate):
            return sum(int(any(predicate(x) for x in points)) for _,points in rows)
        result["agents"].append(dict(games=count(lambda x:True),
            missed=count(lambda x:not x["hit"]),
            lost_despite=sum(1 for r,p in rows if p and r["score"]==actor),
            delivered=count(lambda x:x["hit"]),converted=count(lambda x:x["converted"]),
            failed_finish=count(lambda x:x["hit"] and not x["converted"]),
            avoidable=count(lambda x:x["converted"] and x["prev"] and x["escape"]),
            preempt_only=count(lambda x:x["converted"] and x["prev"] and not x["escape"] and x["preempt"]),
            forced_previous=count(lambda x:x["converted"] and x["prev"] and not x["escape"] and not x["preempt"])))
    return result


def run():
    suffix="frontier-b1"
    files=[REPORT/("web-"+k+"-"+suffix+".json") for k in ("match","starts")]
    d,positions=map(read,files)
    if d["spec"]["trial"]!=positions["trial"]:
        raise ValueError("ルールの版")
    spec=positions["trial"]
    ru=lineage(spec)
    starts=[dict(start=k,turns=[]) for k in range(3)]+positions["starts"]
    results={}
    for label,record in d["matches"].items():
        rows=[trace(ru,r,starts[r["i"]]) for r in record["rows"]]
        fixed=[x for x in rows if x["i"]>=3]
        if len(rows)!=2*len(starts) or any(r["sims"]!=list(map(int,label.split("-"))) for r in record["rows"]):
            raise ValueError("設定")
        overall=panel(fixed)
        results[label]=dict(all=overall,empty=panel([r for r in rows if r["i"]<3]),
            byStart=[panel([r for r in fixed if r["start"]==k]) for k in range(3)],rows=rows)
        print(label,overall["n"],round(overall["first"]["mean"]*100,2),overall["agents"])
    return dict(trial=spec,proof=fingerprint(),inputs={f.name:hashlib.sha256(f.read_text(encoding="utf8").encode()).hexdigest()
                                                   for f in files},results=results)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    options=p.parse_args()
    result=run()
    if options.report:
        store("web-pressure-"+result["trial"]["id"],result)
