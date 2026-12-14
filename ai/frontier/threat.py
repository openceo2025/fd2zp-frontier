"""温存したのに結局使わなかった局面で、相手の応手が変わったか。事後群を因果効果と混同しない。"""
import argparse
import json

import numpy as np

from .arena import STORE,read
from .balance import clustered_moments
from .branches import BASE
from .core import KEEP,PASS,TO
from .insight import E
from .joker import load
from .measure import C


def reply(tokens):
    """配置の駒種・昇格の違いを除く盤上の一手と、その手での宣言を返す。"""
    t=int(tokens[0])
    if t>PASS:
        raise ValueError("着手がありません")
    square=PASS if t==PASS else t&63 if t&0x8000 else t&4095
    declaration=int(tokens[1])-TO if len(tokens)>1 and tokens[1]>=TO else None
    return square,declaration


def outcome(row):
    return 1 if row[C["a_first"]] else -1


def inspect(tag):
    meta,e,x,valid,groups=load(tag)
    root=STORE/meta["source"]/meta["manifest"][0]["file"]
    with np.load(root,allow_pickle=False) as data:
        spec=json.loads(str(data["cfg"]))["rules"][meta["variant"]]
    flags=[]
    for f in sorted((BASE/tag).glob("*.npz")):
        cfg,y,lines=read(f)
        for i in range(len(y)//3):
            b,c=y[i*3+1:i*3+3]
            v=e[i+cfg["offset"]]
            start=int(v[E["token"]])+1
            l,r=lines[i*3+1:i*3+3]
            if not np.array_equal(l[:start],r[:start]) or l[start-1]!=KEEP:
                raise ValueError("見送りまでの棋譜が不一致")
            a1,a2=reply(l[start:]),reply(r[start:])
            used=forced=False
            for p in (1,2):
                if c[C["who"+str(p)]]==outcome(c):
                    raise ValueError("消したはずの権利が残っています")
                if b[C["who"+str(p)]]==outcome(b):
                    used=True
                    lim=spec["limit"+str(p)]
                    forced=lim>0 and b[C["len"+str(p)]]>=lim
            flags.append((used,forced,a1[0]!=a2[0],a1[1]!=a2[1],l[start]!=r[start]))
    used,forced,move,switched,raw=np.asarray(flags,dtype=bool).T
    shift=move|switched
    score=x[:,1]-x[:,2]
    reduced=(e[:,E["drop_good"]]>=2)&(e[:,E["hold_good"]]<=1)
    def describe(select):
        k=select&valid
        def summary(z):
            return clustered_moments(z[k],groups[k])
        return dict(n=int(k.sum()),later_use=summary(used),forced=summary(forced),reply=summary(shift),
                    square=summary(move),declared=summary(switched),code_only=summary(raw&~shift),
                    net=summary(score),gain=summary(score>0),loss=summary(score<0),
                    squeeze=summary(reduced),squeezed_and_gained=summary(reduced&(score>0)),
                    unused_changed_gained=summary(~used&shift&(score>0)),
                    unused_changed_lost=summary(~used&shift&(score<0)))
    def groups_by_usage(mask):
        return dict(all=describe(mask),unused=describe(mask&~used),forced=describe(mask&forced),voluntary=describe(mask&used&~forced))
    lead=e[:,E["positional"]]>=.65
    behind=e[:,E["positional"]]<=.35
    return dict(tag=tag,source=meta["source"],rule=spec,omitted=int((~valid).sum()),
                total=groups_by_usage(valid),ahead=groups_by_usage(lead),behind=groups_by_usage(behind),
                phases=[dict(ahead=groups_by_usage(lead&(e[:,E["phase"]]==p)),
                             behind=groups_by_usage(behind&(e[:,E["phase"]]==p)),
                             all=groups_by_usage(e[:,E["phase"]]==p)) for p in (1,2)])


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    o=p.parse_args()
    for tag in o.tags:
        d=inspect(tag)
        (BASE/tag/"threat.json").write_text(json.dumps(d,indent=2,allow_nan=False),encoding="utf8")
        print(tag,"phase / class / n / later use % / forced % / changed % / unused+changed+gain % / unused+changed+loss %")
        for i,q in enumerate(d["phases"]):
            for label in ("all","behind","ahead"):
                v=q[label]["all"]
                if v["n"]:
                    print(i+1,label,v["n"],*(round(v[k]["value"]*100,2) for k in
                        ("later_use","forced","reply","unused_changed_gained","unused_changed_lost")))


if __name__=="__main__":
    main()
