"""終了した棋譜の盤と行動を固定したとき、何局が採点法に敏感かを調べる。
学習した方針で新しいコミを指す実験とは区別する。
python -m frontier.komi pure v13 wave --report
"""
import argparse
from collections import Counter
from itertools import product

import numpy as np
from .arena import read,STORE
from .contrast import read as grouped
from .evidence import files,store
from .measure import C
from .debut import notation
from .core import KEEP,TO

def us(x):
    # チェスは白先手、それ以外の2つは黒先手。色は開始後に変わらない。
    return np.where(x[:,C["start"]]==0,1,-1)


def rescore(x,params,go,rev,to):
    """記録された点差は白から見たもの。コミだけ差し替えて先手からの勝敗に戻す。"""
    if (x[:,C["reason"]]==9).any():
        raise ValueError("打切り局を再採点できません")
    y=x[:,C["result"]].astype(float)
    for m,name,new in ((1,"komi",go),(2,"revkomi",rev)):
        hit=x[:,C["final"]]==m
        row=x[hit]
        direction=us(row)
        original=row[:,C["score"]].astype(float)*direction
        if np.any(np.sign(original)!=y[hit]):
            raise ValueError("点差と実際の勝敗が一致しません")
        base=original-(-1 if params["komi_to"] else direction)*params[name]
        if not np.allclose(base,np.round(base)):
            raise ValueError("コミを除いた点差が整数になりません")
        y[hit]=np.sign(base+(-1 if to else direction)*new)
    return y


def cell(legal,params,proposal):
    go,rev,to=proposal
    original=legal[:,C["result"]]
    y=rescore(legal,params,go,rev,to)
    starts=[legal[:,C["start"]]==m for m in range(3)]
    s=[float((y[t].mean()+1)/2) for t in starts]
    return dict(go=go,rev=rev,to=to,first=s,gap=max(s)-min(s),
                affected=[int((y[t]!=original[t]).sum()) for t in starts],
                draws=[int((y[t]==0).sum()) for t in starts],
                excess=max(max(s)-.53,.47-min(s),max(s)-min(s)-.03))


def summary(x,params):
    a=x[x[:,C["reason"]]!=9]
    current=tuple(params[k] for k in ("komi","revkomi","komi_to"))
    tries=list(dict.fromkeys([current]+list(product([.5,1.5,2.,2.5,3.5,4.5,5.5],[-1.5,-.5,0.,.5,1.5],[0,1]))))
    prepared=[cell(a,params,c) for c in tries]
    return dict(n=len(x),cut=len(x)-len(a),current=prepared[0],fixed=prepared)


def prefix(line):
    result=[]
    for m in line:
        if m==KEEP:
            continue
        if m>=TO:
            result.append("→"+("chess","go","reversi")[m-TO])
            break
        result.append(notation([int(m)]))
        if len(result)==6:
            break
    return " ".join(result)


def inspect(tag,key_list):
    plan,spec,table=grouped(tag)
    rows={}
    for k in key_list:
        params=plan[k]
        job=list(plan).index(k)
        blocks={g:a[a[:,0]==job] for g,a in table.items()}
        rows[k]=dict(settings=params)
        z=rows[k]
        by={g:summary(x,params) for g,x in blocks.items()}
        z["groups"]=by
        z["combined"]=summary(np.concatenate(list(blocks.values())),params)
        best=min(range(len(z["combined"]["fixed"])),key=lambda j:max(v["fixed"][j]["excess"] for v in by.values()))
        z["best_fixed"]=dict(index=best,worst=max(v["fixed"][best]["excess"] for v in by.values()))
        a=Counter()
        half=Counter()
        w=Counter()
        f=Counter()
        for file in sorted((STORE/tag).glob("*.npz")):
            _,x,lines=read(file)
            for row,line in zip(x,lines):
                if int(row[0])!=job or row[1]!=0 or row[4]==9:
                    continue
                fifth=row[C["len1"]]==5 and row[C["phases"]]>1
                last=row[5]==1 and row[21]==.5
                if last:
                    half["white"]+=1
                    half["first_switched"]+=int(row[C["who1"]]==1)
                    half["fifth"]+=int(fifth)
                if fifth:
                    name=prefix(line)
                    a[name]+=1
                    w[name]+=int(1+row[3])
                    f[name]+=int(last)
        z["chess_start"]=dict(go_white_half=dict(half),go_on_5=sum(a.values()),
              go_on_5_score=sum(w.values())/2/sum(a.values()) if a else None,most=[
            dict(prefix=seq,n=n,first=w[seq]/2/n,white_half=f[seq]) for seq,n in a.most_common(12)])
    return dict(source=tag,files=files(STORE/tag),settings=spec,results=rows)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    d=inspect(o.tag,o.keys)
    for k,r in d["results"].items():
        print(k,r["chess_start"]["go_white_half"],r["best_fixed"])
        for a in r["combined"]["fixed"]:
            if a["to"]==0 and a["rev"]==0 and a["go"] in (1.5,2.,2.5,3.5):
                print(a["go"],a["affected"],np.round(100*np.array(a["first"]),2),round(a["gap"]*100,2))
    if o.report:
        store("komi-"+o.tag,d)


if __name__=="__main__":
    main()
