"""実際に指し切った分岐を対局後の練習問題にする。説明用に選んだ標本と集計の標本を分ける。"""
import argparse
import json
from pathlib import Path
import random

import numpy as np

from .arena import STORE,read,sha
from .branches import BASE
from .core import ROOT,TO,KEEP,rules
from .edition import edition,game_rules
from .insight import E
from .measure import C

MODES=("chess","go","reversi")


def examples(tag):
    for path in sorted((BASE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        origin=cfg["manifest"][0]
        with np.load(STORE/cfg["source"]/origin["file"],allow_pickle=False) as d:
            rule=json.loads(str(d["cfg"]))["rules"][cfg["variant"]]
        with np.load(path,allow_pickle=False) as d:
            events=d["events"]
        for i,v in enumerate(events):
            a,b=x[i*3:i*3+2]
            la,lb=lines[i*3:i*3+2]
            k=int(v[E["token"]])
            assert np.array_equal(la[:k],lb[:k]) and la[k]>=TO and lb[k]==KEEP
            def val(row):
                return int(row[C["result"]]*(1 if row[C["a_first"]] else -1))
            if 9 in (a[C["reason"]],b[C["reason"]]) or abs(val(a)-val(b))!=2:
                continue
            if min(a[C["plies"]],b[C["plies"]]) < v[E["ply"]]+5:
                continue
            if v[E["ply"]]<6 or max(len(la),len(lb))>300:
                continue
            gap=v[E["now0"]:E["now5"]+1]-v[E["hold0"]:E["hold5"]+1]
            actual=bool(v[E["actual"]])
            side=int(v[E["side"]])
            record=dict(start=MODES[int(v[E["start"]])],before=la[:k].tolist(),
                        change=la[k:].tolist(),keep=lb[k:].tolist(),
                        fromMode=MODES[int(v[E["mode"]])],actor="B" if side else "W",
                        ply=int(v[E["ply"]]),recordedChange=actual,
                        changeWon=bool(val(a)>0),delta=[round(float(q),4) for q in gap],
                        source=tag,trial=int(i+cfg["offset"]),sims=cfg["sims"])
            priority=2*(actual!=record["changeWon"])+.6*(v[E["positional"]]<.35)+.4*(v[E["phase"]]==2)
            if val(a)>0:
                priority+=float(gap[0]<.05 and gap[3]>=.1)+float(gap[0]<.05 and gap[1:3].max()>=.1)
            else:
                priority+=float(gap[0]>.1 and gap[3]<-.1)
            yield priority,record,rule,cfg


def pick(tag):
    cases=list(examples(tag))
    out=[]
    rng=random.Random(301014)
    rng.shuffle(cases)
    cases.sort(key=lambda x:x[0],reverse=True)
    for won in (True,False):
        for mode in MODES:
            found=next((r for _,r,_,_ in cases if r["changeWon"]==won and r["fromMode"]==mode and
                        all(o["before"]!=r["before"] for o in out)),None)
            if found:
                out.append(found)
    if len(out)<2 or len(set(q["changeWon"] for q in out))!=2:
        raise ValueError("両側の実例が足りません")
    rng.shuffle(out)
    _,_,rule,config=cases[0]
    return dict(rule=rule,variant=config["variant"],net=config["net"],teachers=config["teachers"],cases=out,
                data=[dict(file=f.name,sha256=sha(f)) for f in sorted((BASE/tag).glob("*.npz"))])


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--beta",action="store_true",help="既定はv1.3の研究問題")
    p.add_argument("--edition",help="過去の試験版の識別子")
    o=p.parse_args()
    bundle=pick(o.tag)
    version=edition(o.edition) if o.beta or o.edition else None
    if not np.array_equal(rules(**bundle["rule"]),rules(**game_rules(version))):
        raise ValueError("研究問題と配布中のルールが一致しません")
    if version: bundle["edition"]=version["id"]
    name=version["id"] if version else "reference"
    dest=ROOT.parent/"apps"/"web"/"src"/"study"/f"{name}.json"
    dest.parent.mkdir(exist_ok=True,parents=True)
    text=json.dumps(bundle,separators=(",",":"),ensure_ascii=False,allow_nan=False)+"\n"
    if dest.exists() and dest.read_text(encoding="utf8")!=text:
        raise ValueError(f"別の問題集があります {dest}")
    if not dest.exists():
        dest.write_text(text,encoding="utf8")
    for q in bundle["cases"]:
        print(q["trial"],q["fromMode"],q["ply"],int(q["recordedChange"]),int(q["changeWon"]),q["delta"])


if __name__=="__main__":
    main()
