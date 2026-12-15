"""リバーシで負けない手・一手の受けで逆転する手を全手で照合し、配布版に指させる。"""
import argparse
from fractions import Fraction
import json

import numpy as np

from .arena import prepare,read,STORE
from .cold import SetPlayer,spec,CONFIG,code
from .core import ROOT,State,TO,PASS,rules
from .edition import game_rules
from .endings import squares
from .evidence import files,store
from .insight import view,V
from .measure import C
from .reader import rank, DEPTHS
from .short_web import move
from .train import check_stop

CACHE = ROOT/"data"/"browser"/"endplay"
SOURCE = STORE/"pure"


def offer(points):
    """普通に受ければ勝てる相手の、次の応手の見落としを誘う手。"""
    if any(a>=0 for a,b,c,d in points.values()):
        return None
    candidates = [(Fraction(c,b),c,-at) for at,(a,b,c,d) in points.items() if c>0]
    return -max(candidates)[2] if candidates else None


def unpack(seq):
    turns=[]
    for t in seq:
        if t<=PASS:
            turns.append([int(t),None])
        elif t>=TO:
            turns[-1][1]=int(t-TO)
    return turns


def options(s):
    return {str(i):v for i,(v,n,a,b) in squares(s).items()}


def question(s,seq,points,kind,behind,mask,record):
    q = s.copy()
    line = list(map(int,seq))
    attack = None
    if kind=="reply":
        at = offer(points)
        m = min(t for t in s.moves() if (t&63)==at)
        q.apply(m)
        line.append(int(m))
        if q.info()["stage"]!=0:
            raise ValueError("次の一手")
        attack = [int(m),list(points[at])]
    choices = options(q)
    if attack:
        a,b,c,d = attack[1]
        vals = list(choices.values())
        if (len(vals)!=b or max(vals)!=-a or sum(v<=0 for v in vals)!=c or sum(v<0 for v in vals)!=d):
            raise ValueError("相手の応手と元の読みが一致しません")
    elif not (min(choices.values())<0<=max(choices.values())):
        raise ValueError("助かる手と負ける手が必要")
    return dict(record=record,kind=kind,behind=behind,options=choices,attack=attack,
                layout=mask,turns=unpack(line),side=q.info()["turn"])


def extract(cfg,row,line,ru,record):
    if not np.array_equal(ru,rules(**cfg["rules"]["wave"])):
        raise ValueError("版違い")
    a = view(ru,row,line,False)
    if not a[-1,V["fixed"]]:
        return []
    if int(row[C["start"]])!=0:
        raise ValueError("変更2回後のみ")
    s=State(0,ru)
    found={}
    eligible=False
    for j,t in enumerate(line):
        if a[j,V["mode"]]==2 and a[j,V["fixed"]] and a[j,V["stage"]]==0 and s.board().count(".")<=8:
            points=squares(s)
            if points:
                eligible=True
                if t!=PASS:
                    pos=float(a[j,V["positional"]])
                    behind=(pos if a[j,V["side"]]==a[j,V["first"]] else 1-pos)<=.35
                    bounds=[v[0] for v in points.values()]
                    kind="play" if min(bounds)<0<=max(bounds) else "reply" if offer(points) is not None else None
                    if kind and kind not in found:
                        mask=s.board()
                        found[kind]=question(s,line[:j],points,kind,behind,mask,record)
        s.apply(int(t))
    if not eligible:
        return []
    return [found]


def gather(ru):
    rows=[]
    for path in sorted(SOURCE.glob("*.npz")):
        cfg,x,lines=read(path)
        i=list(cfg["rules"]).index("wave")
        for j in np.flatnonzero((x[:,0]==i)&(x[:,C["reason"]]==8)):
            rows.extend(extract(cfg,x[j],lines[j],ru,[path.name,int(j)]))
    if len(rows)!=573:
        raise ValueError(("確認できた対局数",len(rows)))
    return [g[k] for g in rows for k in ("play","reply") if k in g]


def one(rival,ru,row,saved=None):
    seq=[]
    state=State(0,ru)
    for step in row["turns"]:
        move(state,seq,step)
    if options(state)!=row["options"] or state.info()["turn"]!=row["side"]:
        raise ValueError("手順の復元")
    moves=state.moves()
    choices={}
    def add(name,m):
        if m==PASS or m not in moves or str(m&63) not in row["options"]:
            raise ValueError(("合法手",name,m))
        choices[name]=int(m)
    for d in DEPTHS:
        _,data=rank(ru,0,seq,d)
        add(f"depth{d}",data[0][0])
    for model,n in CONFIG:
        rival.model,rival.sims=model,n
        k=f"{model}-{n}"
        if saved is None:
            m,to=rival.from_web(0,row["turns"])
            if to is not None:
                raise ValueError("終盤の変更")
        else:
            m=saved[k]
        add(k,m)
    if saved is not None and choices!=saved:
        raise ValueError("読み手が一致しません")
    return choices


def summary(data):
    def stats(rows,name):
        scores=[r["options"][str(r["answers"][name]&63)] for r in rows]
        return {k:sum(v(t) for t in scores) for k,v in (
            ("won",lambda t:t>0),("draw",lambda t:t==0),("lost",lambda t:t<0))}
    def many(rows):
        if not rows:
            return dict(n=0)
        return dict(n=len(rows),outcomes={name:stats(rows,name) for name in rows[0]["answers"]})
    return {k:dict(all=many(v),behind=many([r for r in v if r["behind"]])) for k in ("play","reply")
            if (v:=[r for r in data if r["kind"]==k])}


def collect(rival,verify):
    cfg=spec(rival)
    ru=rules(**game_rules(cfg["edition"]))
    data=gather(ru)
    meta=dict(spec=cfg,source=files(SOURCE),digest=code(data))
    print("questions",len(data),flush=True)
    key=code(meta)
    folder=CACHE/key
    folder.mkdir(parents=True,exist_ok=True)
    for i,row in enumerate(data):
        check_stop()
        path=folder/f"{i:04d}.json"
        saved=json.loads(path.read_text(encoding="utf8")) if path.exists() else None
        if saved is None and verify:
            raise ValueError(path)
        ans=one(rival,ru,row,saved)
        if saved is None:
            p=path.with_suffix(".pending")
            p.write_text(json.dumps(ans),encoding="utf8")
            p.replace(path)
        row["answers"]=ans
        if (i+1)%25==0:
            print(i+1,"/",len(data),flush=True)
    return dict(meta=meta,summary=summary(data),questions=data)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    a=p.parse_args()
    prepare(1)
    with SetPlayer() as rival:
        res=collect(rival,a.verify)
    print(res["summary"])
    if a.report:
        store("endplay",res)


if __name__=="__main__":
    main()
