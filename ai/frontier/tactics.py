"""負けた対局に、ルールをまたぐ3手詰めがあったか。教師の評価を使わず全応手を検算。"""
import argparse
import json
from pathlib import Path

import numpy as np

from .arena import STORE, read, sha
from .core import ROOT, State, lib, ptr, rules, TO
from .measure import C
from .train import low_priority


def mates(s):
    found=np.empty((600,2),np.int32)
    count=lib.st_mates(s.h,ptr(found))
    return dict(found[:count].tolist())


def check(s,m,n):
    t=s.copy()
    assert m in s.moves()
    t.apply(m)
    assert TO in t.moves()
    t.apply(TO)
    assert len(t.moves())==n>0
    out={}
    for r in t.moves():
        u=t.copy()
        u.apply(r)
        out[int(r)]=[]
        for a in u.moves():
            v=u.copy()
            v.apply(a)
            if v.info()["reason"]==2 and v.info()["winner"]==s.info()["turn"]:
                out[int(r)].append(int(a))
        assert out[int(r)]
    return out


def find(tag,key):
    cases=[]
    manifest=[]
    count=scanned=games=0
    plan=None
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        rule=cfg["rules"][key]
        if plan is not None and plan!=rule:
            raise ValueError("案が一致しません")
        plan=rule
        ix=list(cfg["rules"]).index(key)
        manifest.append(dict(file=path.name,sha=sha(path),nets=cfg["nets"],sims=cfg["sims"]))
        for j in np.where((x[:,0]==ix)&(x[:,1]==1)&(x[:,7]>=2)&(x[:,3]!=0)&(x[:,4]!=9))[0]:
            row=x[j]
            line=lines[j]
            loser=int(row[3]>0) ^ 1  # 囲碁開始は先手が黒=1
            s=State(1,rules(**rule))
            found=False
            for z,m in enumerate(line):
                v=s.info()
                if v["phase"]>2:
                    break
                if v["mode"]==2 and v["phase"]==2 and v["stage"]==0 and v["turn"]==loser:
                    scanned+=1
                    won=mates(s)
                    if won:
                        count+=1
                        if not found:
                            actor_is_a=bool((loser==1)==bool(row[C["a_first"]]))
                            options={a:check(s,a,b) for a,b in won.items()}
                            used=int(m) in options and z+1<len(line) and line[z+1]==TO
                            if not used:
                                found=True
                                cases.append(dict(before=line[:z].tolist(),answers=options,recorded=int(m),
                                    switched=bool(z+1<len(line) and line[z+1]==TO),
                                    continuation=line[z:].tolist(),mover="B" if loser else "W",
                                    source=tag,file=path.name,uid=int(row[C["uid"]]),
                                    model=cfg["nets"][0 if actor_is_a else -1],sims=cfg["sims"]))
                s.apply(m)
            games+=1
    return dict(rule=plan,key=key,manifest=manifest,games=games,scanned=scanned,found=count,cases=cases)


def pick(raw,num):
    # 盤上の候補が多すぎず、応手を数手比べられるものを残す。
    cases=[]
    def replies(item):
        return min(len(v) for v in item["answers"].values())
    for r in sorted(raw["cases"],key=lambda r:(len(r["answers"])!=1,abs(3-replies(r)),len(r["before"]))):
        if len(cases)>=num:
            break
        if not any(r["before"]==s["before"] for s in cases) and replies(r)<=10:
            cases.append(r)
    if not cases:
        raise ValueError("適切な3手詰めがありません")
    return dict(raw,cases=cases)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("key")
    p.add_argument("--pack",choices=["beta","reference"])
    p.add_argument("--num",type=int,default=3)
    o=p.parse_args()
    low_priority()
    src=find(o.tag,o.key)
    path=ROOT/"data"/"insight"/f"mates-{o.tag}-{o.key}.json"
    path.parent.mkdir(exist_ok=True,parents=True)
    path.write_text(json.dumps(src,ensure_ascii=False,allow_nan=False),encoding="utf8")
    print(o.key,"go games",src["games"],"loser turns in reversi",src["scanned"],"winning offers",src["found"],"missed games",len(src["cases"]))
    if o.pack:
        from .arena import V13
        from .edition import current
        expected=current() if o.pack=="beta" else V13
        if not np.array_equal(rules(**expected),rules(**src["rule"])):
            raise ValueError("版が違います")
        out=pick(src,o.num)
        dest=ROOT.parent/"apps"/"web"/"src"/"study"/f"mates-{o.pack}.json"
        content=json.dumps(out,separators=(",",":"),ensure_ascii=False,allow_nan=False)+"\n"
        if dest.exists() and dest.read_text(encoding="utf8")!=content:
            raise ValueError(f"問題集は上書きしません {dest}")
        if not dest.exists():
            dest.write_text(content,encoding="utf8")
        for q in out["cases"]:
            print(q["model"],q["mover"],q["uid"],len(q["before"]),[len(a) for a in q["answers"].values()])


if __name__=="__main__":
    main()
