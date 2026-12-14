"""分野別の学習と、探索量を増やしただけの試験を別に採点する。"""
import argparse
from itertools import combinations
import json
from pathlib import Path
import math

import numpy as np

from .balance import Z,moments
from .contrast import read,outcome
from .core import ROOT

TEAMS=tuple(combinations(range(3),2))
CHECKS=tuple((i,3) for i in range(3))


def contrast(terms):
    """独立な条件からの線形対比。相手・席・開始を予定通り等しく重み付けする。"""
    if not terms:
        raise ValueError("空の対比")
    n=0
    v=0
    variance=0
    for w,a in terms:
        r=moments(a)
        if r["n"]<2:
            raise ValueError("各席2局以上が必要")
        n+=r["n"]
        v+=w*r["value"]
        variance+=(w*r["se"])**2
    se=math.sqrt(variance)
    return dict(n=n,value=v,se=se,lo=v-Z*se,hi=v+Z*se)


def cells(x):
    u,seat,score=outcome(x)
    return {(m,first):score[(u[:,1]==m)&(seat==first)] for m in range(3) for first in (True,False)}


def assess(x,a,b):
    q=cells(x)
    def left(m):
        return contrast([(.5,q[m,t]) for t in (True,False)])
    def first(weights):
        return contrast([(w,q[m,t] if t else 1-q[m,t]) for (m,t),w in weights.items() if w])
    eq={k:1/6 for k in q}
    own={(m,t):(.5 if m==(a if t else b) else 0) for m,t in q}
    visits=x[:,34:40].reshape(-1,2,3)
    given=contrast([(eq[k],v) for k,v in q.items()])
    ability=given["lo"]>.45 and given["hi"]<.55 and not np.any(x[:,4]==9)
    return dict(n=len(x),cut=int(sum(x[:,4]==9)),left=given,
                first_equal=first(eq),first_own=first(own),
                choice_effect=first({k:own[k]-eq[k] for k in q}),
                first_own_by_seat=[moments(q[a,True]),moments(1-q[b,False])],
                by_start=[left(m) for m in range(3)],
                mean_visits=visits.mean(axis=0).tolist(),
                point=bool(.45-1e-12<=given["value"]<=.55+1e-12),interval=bool(ability))


def local_skill(x,a):
    q=cells(x)
    gain=contrast([(.5,q[a,t]) for t in (True,False)])
    off=contrast([(.25,q[m,t]) for m,t in q if m!=a])
    diff=contrast([(.5 if m==a else -.25,q[m,t]) for (m,t) in q])
    return dict(own=gain,others=off,difference=diff,cut=int(sum(x[:,4]==9)),
                checked=bool(gain["lo"]>.5 and diff["lo"]>0 and not np.any(x[:,4]==9)))


def analyze(tags,focus):
    # 実在する重み・条件を照合してから、ラベルと先後を解釈する。
    records={}
    games={}
    plans=None
    identities={}
    conditions=None
    required=TEAMS if focus else TEAMS+CHECKS
    if len(tags)!=(3 if focus else 1):
        raise ValueError("集中探索は CG / CR / GR の順の3群。専門学習は6組の1群")
    for k,tag in enumerate(tags):
        rules,env,data=read(tag)
        if plans is not None and (list(rules)!=list(plans) or rules!=plans):
            raise ValueError("比較案の違い")
        plans=rules
        if focus and list(data)!=["0-0"]:
            raise ValueError("同じモデルを指定")
        for g,x in data.items():
            a,b=TEAMS[k] if focus else map(int,g.split("-"))
            cfg=env[g]["settings"]
            if (a,b) not in required or (a,b) in games:
                raise ValueError("専門の組の不一致")
            if cfg["pro"] or cfg["consult"] or cfg.get("strategy") or cfg.get("matrix"):
                raise ValueError("最後まで統合AI同士で指してください")
            expected=np.zeros((2,3))
            if focus:
                expected[0,a]=expected[1,b]=4*cfg["sims"]
            if not np.array_equal(cfg["focus"],expected):
                raise ValueError("専門と追加の探索量が不一致")
            same={h:v for h,v in cfg.items() if h not in ("nets","checksums","focus")}
            if conditions is not None and same!=conditions:
                raise ValueError("条件が一致しません")
            conditions=same
            names=[0] if focus else [a,b]
            for i,s in zip(names,cfg["checksums"],strict=True):
                if identities.setdefault(i,s)!=s:
                    raise ValueError("重みが違います")
            games[a,b]=x
            records[f"{a}-{b}"]=env[g]
    if set(games)!=set(required) or len(set(identities.values()))!=len(identities):
        raise ValueError("組の過不足、または同じ重みの再利用")
    single=[i for i,r in enumerate(plans.values()) if not r["changes"]]
    if not focus and len(single)!=1:
        raise ValueError("専門学習の単体試験を1つ指定")
    checks={}
    if not focus:
        for a,b in CHECKS:
            x=games[a,b]
            checks[a]=local_skill(x[x[:,0]==single[0]],a)
    rows={}
    for i,name in enumerate(plans):
        pairs={}
        for a,b in TEAMS:
            x=games[a,b]
            pairs[f"{a}-{b}"]=assess(x[x[:,0]==i],a,b)
        rows[name]=dict(pairs=pairs,all_point=all(r["point"] for r in pairs.values()),
                        all_interval=all(r["interval"] for r in pairs.values()))
    return dict(tags=tags,protocol="focus" if focus else "specialists",rules=plans,conditions=records,
                single_validation=checks,validated=bool(checks and all(x["checked"] for x in checks.values())),rows=rows)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--focus",action="store_true")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    result=analyze(o.tags,o.focus)
    folder=ROOT/("reports/frontier-next" if o.report else "data/insight")
    folder.mkdir(exist_ok=True,parents=True)
    (folder/("specialists-"+Path(o.tags[0]).name+".json")).write_text(
        json.dumps(result,ensure_ascii=False,allow_nan=False),encoding="utf8")
    pp=lambda a:round(a["value"]*100,2)
    for k,v in result["single_validation"].items():
        print(k,"vs mixed",pp(v["own"]),pp(v["others"]),pp(v["difference"]),v["checked"])
    for name,row in result["rows"].items():
        print(name,"A",*[pp(r["left"]) for r in row["pairs"].values()],"first own",
              *[pp(r["first_own"]) for r in row["pairs"].values()],row["all_point"],row["all_interval"])


if __name__=="__main__":
    main()
