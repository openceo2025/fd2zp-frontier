"""先後を入れ替えた対局。得意分野、変更の習慣、探索量の差を開始選択と分けて表示する。"""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import numpy as np
from .balance import gates,moments
from .core import ROOT

STORE=ROOT/"data"/"arena"


def read(tag):
    games=defaultdict(list)
    environment={}
    plans=None
    for path in sorted((STORE/tag).glob("*.npz")):
        group=path.stem.split("-")
        key="-".join(group[:2])
        with np.load(path,allow_pickle=False) as f:
            cfg=json.loads(str(f["cfg"]))
            x=f["x"]
            if plans is not None and (plans!=cfg["rules"] or list(plans)!=list(cfg["rules"])):
                raise ValueError("案の順または内容が一致しません")
            plans=cfg["rules"]
            settings={k:v for k,v in cfg.items() if k not in ("rules","seed","n","dll","seconds")}
            env=environment.setdefault(key,dict(settings=settings,blocks=[],libraries=[]))
            if cfg["dll"] not in env["libraries"]:
                env["libraries"].append(cfg["dll"])
            if env["settings"]!=settings:
                raise ValueError("異なる条件を混ぜて集計できません")
            env["blocks"].append((cfg["seed"],cfg["n"]))
            if len(set(i[0] for i in env["blocks"]))!=len(env["blocks"]):
                raise ValueError("乱数の重複")
            if len(x)!=cfg["n"]*3*len(plans) or len(np.unique(x[:,25]))!=len(x):
                raise ValueError("対局番号の不一致")
            games[key].append(x[np.argsort(x[:,25])])
    if not games:
        raise ValueError(tag)
    return plans,environment,{k:np.vstack(v) for k,v in games.items()}


def outcome(x):
    u=x[x[:,4]!=9]
    a=u[:,2]>0
    own=(np.where(a,u[:,3],-u[:,3]).astype(float)+1)/2
    return u,a,own


def summary(x):
    u,a,own=outcome(x)
    strengths=u[:,34:40].reshape((-1,2,3))
    cost=np.mean(strengths,axis=0,dtype=float)
    by_start=[moments(own[u[:,1]==m]) for m in range(3)]
    b=gates(x,dict(start=1,reason=4,final=5,result=3))
    return dict(n=len(x),balance=b,a=moments(own),a_starts=by_start,
                a_first=moments(own[a]),a_second=moments(own[~a]),winner_a=int((own==1).sum()),
                a_cost=cost[0].tolist(),b_cost=cost[1].tolist(),mean_visits=cost.sum(1).tolist(),
                use_a=float(np.mean(((u[:,28]!=0)&((u[:,28]>0)==a))|((u[:,31]!=0)&((u[:,31]>0)==a)))),
                uses_two=float(np.mean(u[:,7]==3)),a_first_to_act=float(np.mean((u[:,28]!=0)&((u[:,28]>0)==a))),
                length=[np.quantile(u[u[:,1]==m,8],[.1,.25,.5,.75,.9]).tolist() for m in range(3)])


def specialty(x,a,b):
    u,seat,score=outcome(x)
    first=(u[:,3].astype(float)+1)/2
    offer=(u[:,1]==np.where(seat,a,b))
    return dict(a_mode=a,b_mode=b,first_equal_starts=moments(first),
                first_own=moments(first[offer]),own_by_seat=[moments(first[offer&s]) for s in (seat,~seat)],
                opponent_game=moments(first[u[:,1]==np.where(seat,b,a)]),
                data=[dict(n=int(sum(seat==p)),a_score=[moments(score[(seat==p)&(u[:,1]==m)]) for m in range(3)])
                      for p in (True,False)])


def effect(x,y):
    """同じ乱数系列の試合を、片側だけに異なる宣言方針を課した試合と対応付ける。"""
    if x.shape!=y.shape or not np.array_equal(x[:,[0,1,2,25]],y[:,[0,1,2,25]]):
        raise ValueError("試験条件または席順が異なります")
    both=(x[:,4]!=9)&(y[:,4]!=9)
    u,_,a=outcome(x[both])
    _,_,b=outcome(y[both])
    return dict(paired=int(both.sum()),excluded=int((~both).sum()),delta=moments(a-b),
                by_start=[moments((a-b)[u[:,1]==i]) for i in range(3)],
                better=int((a>b).sum()),worse=int((a<b).sum()))


def analyze(tag,control=None,pair=None,trained=False):
    rules,environment,data=read(tag)
    if control:
        plans,base,other=read(control)
        if plans!=rules or set(base)!=set(environment):
            raise ValueError("対照が不一致")
        for g,env in environment.items():
            if base[g]["blocks"]!=env["blocks"] or base[g]["libraries"]!=env["libraries"] or any(env["settings"][k]!=v for k,v in base[g]["settings"].items()):
                raise ValueError("乱数などの試験条件が不一致")
    rows={}
    for k,rule in enumerate(rules):
        groups={}
        for g,all_games in data.items():
            x=all_games[all_games[:,0]==k]
            r=summary(x)
            if control:
                r["paired"]=effect(x,other[g][other[g][:,0]==k])
            a,b=map(int,g.split("-"))
            if trained and a<3 and b<3 and a!=b:
                r["specialization"]=specialty(x,a,b)
            if pair:
                r["specialization"]=specialty(x,*pair)
            groups[g]=r
        rows[rule]=groups
    return dict(source=tag,control=control,conditions=environment,groups=rows)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--control")
    p.add_argument("--pair",type=int,nargs=2)
    p.add_argument("--trained",action="store_true")
    p.add_argument("--report",action="store_true")
    p.add_argument("--show",type=int,default=8)
    o=p.parse_args()
    d=analyze(o.tag,o.control,o.pair,o.trained)
    folder=ROOT/("reports/frontier-next" if o.report else "data/insight")
    folder.mkdir(exist_ok=True,parents=True)
    (folder/f"contrast-{Path(o.tag).name}.json").write_text(json.dumps(d,ensure_ascii=False,allow_nan=False),encoding="utf8")
    def pp(v):
        return round(v["value"]*100,2)
    for label,row in list(d["groups"].items())[:o.show]:
        for g,r in row.items():
            b=r["balance"]
            print(label,g,r["n"],[pp(x) for x in b["first"]],round(b["gap"]*100,2),"A",pp(r["a"]),
                  [pp(x) for x in r["a_starts"]],"探索量",*(round(v) for v in r["mean_visits"]),
                  ("得意開始の先手 %.2f"%pp(r["specialization"]["first_own"])) if "specialization" in r else "",
                  ("方針効果 %.2f"%pp(r["paired"]["delta"])) if "paired" in r else "")


if __name__=="__main__":
    main()
