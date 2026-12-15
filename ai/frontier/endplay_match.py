"""一回の読み違いを実際の勝ちにできたか。β1の405局、最善応手なら負ける側から。"""
import argparse
from collections import defaultdict
import json

from .arena import prepare,sha
from .cold import SetPlayer,spec,code
from .core import ROOT, State, PASS, rules
from .edition import game_rules
from .endings import squares
from .evidence import store,REPORT
from .reader import rank
from .short_web import move
from .train import check_stop

OUT = ROOT/"data"/"browser"/"endplay-match"
JOBS = ("depth2","depth3","depth5","perfect","offer5","offer-perfect")


def choose(s,ru,seq,pts,method):
    if method.endswith("perfect"):
        top=max(pts,key=lambda k:(pts[k][0],-k))
        return PASS if top==64 else min(int(v) for v in s.moves() if (v&63)==top)
    return rank(ru,0,seq,int(method[-1]))[1][0][0]


def outcome(x):
    return 1 if x>0 else -1 if x<0 else 0


def path_stats(levels):
    if not levels or levels[0]>=0:
        raise ValueError("開始図で最善なら負ける側が指すこと")
    recovery=next((i for i,v in enumerate(levels) if v>=0),None)
    if recovery is not None and recovery%2:
        raise ValueError("相手が勝ちを手放す前に回復")
    return dict(first=outcome(levels[2]),end=outcome(levels[-1]),back=recovery,
                lostAgain=recovery is not None and any(v<0 for v in levels[recovery:]))


def play(rival,ru,row,method,cache,saved):
    s=State(0,ru)
    root=row["turns"][:-1]
    side=row["side"]^1
    seq=[]
    for t in root:
        move(s,seq,t)
    if s.info()["turn"]!=side or s.board()!=row["layout"]:
        raise ValueError("比較の開始局面")
    rest=[]
    values=[]
    while s.info()["stage"]!=2:
        pts=squares(s)
        me=s.info()["turn"]==side
        score=max(v[0] for v in pts.values())*(1 if me else -1)
        if values and values[-1]!=score:
            raise ValueError("完全読みと手順")
        if not values:values.append(score)
        if me:
            m=row["attack"][0] if not rest and method.startswith("offer") else choose(s,ru,seq,pts,method)
        else:
            key=tuple(seq)
            if key in cache:
                m=cache[key]
            elif saved is not None:
                m=cache[key]=saved["line"][len(rest)]
            else:
                m,to=rival.from_web(0,root+[[a,None] for a in rest])
                if to is not None:raise ValueError("宣言不可")
                cache[key]=m
            if len(rest)==1 and rest[0]==row["attack"][0] and m!=row["answers"]["A50-256"]:
                raise ValueError("同じ手順でA50の応手が違います")
        drift=pts[64 if m==PASS else m&63][0]*(1 if me else -1)
        if (me and drift>score) or (not me and drift<score):
            raise ValueError("石差の向き")
        move(s,seq,[m,None])
        rest.append(m)
        values.append(drift)
    b=s.board()
    discs=[sum(c.isupper() for c in b),sum(c.islower() for c in b)]
    if (values[-1]!=discs[side]-discs[side^1] or s.info()["reason"]!=8
        or s.info()["winner"]!=(2 if values[-1]==0 else side if values[-1]>0 else side^1)):
        raise ValueError("終局判定")
    return dict(line=rest,margin=values,discs=discs,**path_stats(values))


def summary(games,groups):
    def overall(pairs):
        rows=list(pairs.values())
        wdl=lambda key:[sum(r[key]==v for r in rows) for v in (1,0,-1)]
        retained=sum(v["first"]>=0 and v["end"]>=0 for v in rows)
        means=[sum((pairs[i]["end"]+1)/2 for i in ids)/len(ids) for ids in groups.values()]
        return dict(n=len(rows),first=wdl("first"),end=wdl("end"),
                    ever=sum(v["back"] is not None for v in rows),retained=retained,
                    lostAgain=sum(v["lostAgain"] for v in rows),shapes=len(means),
                    shapeScore=sum(means)/len(means),
                    winningShapes=sum(any(pairs[i]["end"]==1 for i in ids) for ids in groups.values()),
                    victories=[i for i,v in pairs.items() if v["end"]==1])
    return {name:overall({i:game[name] for i,game in games.items()}) for name in JOBS}


def run(rival,verify=False):
    path=REPORT/"endplay.json"
    doc=json.loads(path.read_text(encoding="utf8"))
    rival.model,rival.sims="A50",256
    cfg=spec(rival)
    if cfg!=doc["meta"]["spec"]:
        raise ValueError("前回の配布条件")
    ru=rules(**game_rules(cfg["edition"]))
    meta=dict(source=sha(path),model=rival.model,sims=rival.sims,version=1,jobs=list(JOBS))
    dest=OUT/code(meta)
    dest.mkdir(parents=True,exist_ok=True)
    games={}
    shapes=defaultdict(list)
    cache={}
    for i,row in enumerate(doc["questions"]):
        if row["kind"]!="reply":
            continue
        key=row["side"],"".join("." if c=="." else "w" if c.isupper() else "b" for c in row["layout"])
        shapes[key].append(i)
        file=dest/f"{i:04d}.json"
        old=json.loads(file.read_text(encoding="utf8")) if file.exists() else None
        if verify and old is None:
            raise ValueError("未完の標本")
        batch={}
        for k in JOBS:
            check_stop()
            batch[k]=play(rival,ru,row,k,cache,old and old[k])
        if old is None:
            tmp=file.with_suffix(".pending")
            tmp.write_text(json.dumps(batch),encoding="utf8")
            tmp.replace(file)
        elif old!=batch:
            raise ValueError("保存した対局")
        games[i]=batch
        if len(games)%10==0:
            print(len(games),405,"sequences",len(cache),flush=True)
    if (len(games),len(shapes))!=(405,316):
        raise ValueError("元局の数")
    return dict(meta=meta,results=summary(games,shapes),games=games)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    opt=p.parse_args()
    prepare(1)
    with SetPlayer() as rival:
        out=run(rival,opt.verify)
    print(out["results"])
    if opt.report:
        store("endplay-match",out)
