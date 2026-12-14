"""白 f4・b4・g4 から囲碁へ変える作戦。対策の網羅とAIによる続きを別に扱う。"""
import argparse
import json
import re

import numpy as np

from .core import KEEP, State, rules
from .debut import DIR, EVIDENCE, moves, notation, read_games


def play(s,code):
    t=s.copy()
    for a in code:
        t.apply(a)
    return t


def plain(turn):
    return len(turn)==1 or turn[1]==KEEP


def action(s,name):
    return next((a for a in moves(s) if notation(a)==name),None)


def enumerate_pawns(variants):
    jobs=[]
    labels=[]

    def include(prefix,label,defense=(),choice=None):
        jobs.append([key,0,prefix,choice or []])
        labels.append((key,label,tuple(defense)))

    for key,params in variants.items():
        s=State(0,rules(**params))
        w1=action(s,"f2f4")
        if not w1:
            raise ValueError("f4が指せない")
        second=play(s,w1)
        include(w1,"free2")
        for b1 in moves(second):
            first=(notation(b1),)
            if not plain(b1):
                include(w1,"switch2",first,b1)
                continue
            third=play(second,b1)
            w2=action(third,"b2b4")
            if w2 is None:
                include(w1+b1,"stop3",first)
                continue
            fourth=play(third,w2)
            prefix=w1+b1+w2
            include(prefix,"free4",first)
            for b2 in moves(fourth):
                pair=(*first,notation(b2))
                if not plain(b2):
                    include(prefix,"switch4",pair,b2)
                    continue
                here=prefix+b2
                fifth=play(fourth,b2)
                turns=moves(fifth)
                use={notation(a):a for a in turns}
                name="g2g4"
                if name not in use:
                    if {notation(a) for a in turns if plain(a)}=={"g2g3"}:
                        name="g2g3"
                    else:
                        include(here,"blocked",pair)
                        continue
                include(here,"forced" if name=="g2g3" else "free5",pair)
                cut=use.get(name+"→go")
                if cut:
                    include(here,"g3cut" if name=="g2g3" else "cut",pair,cut)
                    include(here,"g3stay" if name=="g2g3" else "stay",pair,use[name])
    if len(set(labels))!=len(jobs):
        raise ValueError("同じ対策を重複して数えている")
    return jobs,labels


def counts(scores):
    a=np.array(scores,dtype=float)
    if a.ndim==1:
        a=a[:,None]
    if not a.size:
        return dict(n=0)
    complete=np.isfinite(a).all(axis=1)
    r=a[complete]
    d=dict(n=len(a),incomplete=int((~complete).sum()))
    if not len(r):
        return d
    return dict(**d,first=r.mean(axis=0).tolist(),wins=(r==1).sum(axis=0).tolist(),
                draws=(r==.5).sum(axis=0).tolist(),all_win=int((r==1).all(axis=1).sum()),
                all_loss=int((r==0).all(axis=1).sum()),no_win=int((r<1).all(axis=1).sum()),
                split=int((np.ptp(r,axis=1)>0).sum()))


def analyze(tags):
    inputs={}
    ledger=[]
    reference=None
    for tag in tags:
        plan,spec,checks,z,_=read_games(tag)
        if plan.get("book")!="three-pawns" or (reference and plan!=reference):
            raise ValueError("対照でない実験を混ぜない")
        reference=plan
        inputs[tag]=dict(settings=spec,hashes=checks)
        ledger.append(np.where(z[:,4]==9,np.nan,(z[:,3]+1.)/2))
    table=np.array(ledger).T.astype(float)
    _,labels=enumerate_pawns(reference["rules"])
    report={}
    for k in reference["rules"]:
        groups={}
        for i,(key,role,defense) in enumerate(labels):
            if k==key:
                groups.setdefault(role,{})[defense]=table[i]
        detail={}
        for role,values in groups.items():
            examples=lambda score: [list(r) for r,v in values.items() if np.all(v==score)]
            detail[role]=dict(counts(list(values.values())),all_loss_lines=examples(0),
                              all_win_lines=examples(1))
        changes={}
        for side in ("","g3"):
            a,b=[groups.get(side+choice,{}) for choice in ("cut","stay")]
            if a.keys()!=b.keys():
                raise ValueError("宣言と見送りで局面の不一致")
            both={r:a[r]-b[r] for r in a if np.all(np.isfinite([a[r],b[r]]))}
            if both:
                dif=np.stack(list(both.values()))
                changes[side or "g4"]=dict(n=len(both),cut=len(a)-len(both),
                    difference=dif.mean(axis=0).tolist(),improved=(dif>0).sum(axis=0).tolist(),
                    harmed=(dif<0).sum(axis=0).tolist(),same=(dif==0).sum(axis=0).tolist(),
                    better_all=[list(r) for r,v in both.items() if (v>0).all()],
                    worse_all=[list(r) for r,v in both.items() if (v<0).all()])
        # 同じ順を全員が指した既存の対照は選別せず残す。
        controls={key:{" ".join(line):[None if not np.isfinite(r) else float(r) for r in v]
                       for line,v in d.items() if line in (("d7d5","e7e5"),("d7d5","e7e6"),
                                                           ("e7e5","d8h4"),("e7e6","d8h4"))}
                  for key,d in groups.items()}
        report[k]=dict(groups=detail,changes=changes,examples=controls)
    return dict(tags=tags,inputs=inputs,units="first player points",games=int(table.size),rules=reference["rules"],
                results=report)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("name")
    p.add_argument("tags",nargs="+")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if not re.fullmatch(r"[-a-zA-Z0-9_]+",o.name):
        p.error("実験名")
    report=analyze(o.tags)
    path=(EVIDENCE if o.report else DIR)/("pawns-"+o.name+".json")
    path.parent.mkdir(exist_ok=True,parents=True)
    if path.exists() and json.loads(path.read_text(encoding="utf8"))!=report:
        raise ValueError("別の報告で上書きしません")
    path.write_text(json.dumps(report,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n",encoding="utf8")
    for k,row in report["results"].items():
        for key,r in row["groups"].items():
            print(k,key,r["n"],r.get("first"),r.get("all_win"),r.get("all_loss"),r["incomplete"])
        print(k,{key:r['difference'] for key,r in row['changes'].items()})
    print(path)


if __name__=="__main__":
    main()
