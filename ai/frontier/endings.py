"""最終リバーシで残る勝負手。残り8マスまで、固定済みの局面に限り完全読み。
python -m frontier.endings baseline v13 v12
"""
import argparse
import json
from pathlib import Path

import numpy as np

from .arena import STORE, read
from .core import PASS, ROOT, State, lib, ptr, rules
from .insight import V, view
from .measure import C
from .train import low_priority


def squares(s):
    a=np.empty((65,4),np.int32)
    k=lib.st_endings(s.h,ptr(a))
    if k==-2:
        return {}
    if k<0:
        raise ValueError(f"この局面では石差だけで決まらない {k}")
    out={i:tuple(map(int,a[i])) for i in np.where(a[:,0]!=-99)[0].tolist()}
    if k!=len(out) or set(out)!={64 if m==PASS else int(m&63) for m in s.moves()}:
        raise ValueError("着手点が一致しません")
    return out


def position(moves,chosen):
    v,n,saved,won=moves[chosen]
    best=max(q[0] for q in moves.values())
    # 最善手との差は最終石数ではなく勝敗の意味で数える。
    sign=lambda x: (x>0)-(x<0)
    return dict(legal=len(moves),possible=sum(q[0]>=0 for q in moves.values()),
                best=best,played=v,threats=sum(q[2]>0 for q in moves.values()),
                winning_threats=sum(q[3]>0 for q in moves.values()),
                chosen_threat=saved>0,reply_n=n,save_n=saved,win_n=won,dropped=sign(v)<sign(best))


def replay(rule,row,line,left,*,calibrate=False):
    p=rules(**rule)
    a=view(p,row,line,calibrate)
    if not a[-1,V["fixed"]]:
        return []
    s=State(int(row[C["start"]]),p)
    records=[]
    for j,m in enumerate(line):
        if (len(line)-j<=left*2 and a[j,V["mode"]]==2 and a[j,V["fixed"]] and a[j,V["stage"]]==0):
            blanks=s.board().count('.')
            if blanks<=left:
                moves=squares(s)
                if moves:
                    side=int(a[j,V["side"]])
                    chosen=64 if m==PASS else int(m&63)
                    cur=dict(left=blanks,side=side,ply=int(a[j,V["ply"]]),passed=m==PASS,**position(moves,chosen))
                    if calibrate:
                        if len(moves)!=a[j,V["unique"]]:
                            raise ValueError("観測と完全読みの着手点が違います")
                        q=float(a[j,V["positional"]])
                        own=q if side==a[j,V["first"]] else 1-q
                        cur.update(behind=own<=.35,proxy=int(a[j,V["good"]])>=2,
                                   rescue=sum(v>=0 or count>0 for v,n,count,w in moves.values()))
                    if records and records[-1]["played"]!=-cur["best"]:
                        raise ValueError("応手と次の局面の完全読みが一致しません")
                    records.append(cur)
        s.apply(m)
    if records:
        board=s.board()
        d=sum(ch.isupper()-ch.islower() for ch in board)
        expected=d if not records[-1]["side"] else -d
        if records[-1]["played"]!=expected:
            raise ValueError("最終石差が一致しません")
        for cur in records:
            cur.update(result=d if not cur["side"] else -d)
    return records


def describe(rows):
    moves=[v for vs in rows for v in vs if not v["passed"]]
    behind=[v for v in moves if v["best"]<0]
    playing=[v for v in moves if v["best"]>=0]
    with_loss=[vs for vs in rows if any(v["best"]<0 and not v["passed"] for v in vs)]
    return dict(games=sum(bool(vs) for vs in rows), decisions=len(moves),
                can_save=len(playing),two_nonlosing=sum(v["possible"]>=2 for v in playing),
                dropped=sum(v["dropped"] for v in playing),perfect_loss=len(behind),
                two_legal=sum(v["legal"]>=2 for v in behind),
                any_trap=sum(v["threats"]>0 for v in behind),
                two_traps=sum(v["threats"]>=2 for v in behind),
                two_winning=sum(v["winning_threats"]>=2 for v in behind),
                played_trap=sum(v["chosen_threat"] for v in behind),
                games_with_loss=len(with_loss),
                games_with_two_traps=sum(any(v["best"]<0 and not v["passed"] and v["threats"]>=2 for v in vs) for vs in with_loss),
                games_rescued=sum(any(v["best"]<0 and not v["passed"] and v["result"]>=0 for v in vs) for vs in with_loss))


def analyze(tag,keys,left):
    groups={k:[] for k in keys}
    counts={k:0 for k in keys}
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        for k in keys:
            i=list(cfg["rules"]).index(k)
            rule=cfg["rules"][k]
            counts[k]+=int((x[:,0]==i).sum())
            for j in np.where((x[:,0]==i)&(x[:,C["reason"]]==8))[0]:
                groups[k].append(replay(rule,x[j],lines[j],left))
    if any(n==0 for n in counts.values()):
        raise ValueError("対局なし")
    return {k:dict(n=counts[k],rev=len(v),empties=left,all=describe(v),
                   five_up=describe([[p for p in vs if p["left"]>=5] for vs in v]),
                   four_down=describe([[p for p in vs if p["left"]<=4] for vs in v])) for k,v in groups.items()}


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("keys",nargs="+")
    p.add_argument("--left",type=int,choices=range(1,11),default=8)
    o=p.parse_args()
    low_priority()
    result=analyze(o.tag,o.keys,o.left)
    path=ROOT/"data"/"insight"/f"endings-{o.tag}-{o.left}.json"
    path.parent.mkdir(exist_ok=True,parents=True)
    before=json.loads(path.read_text()) if path.exists() else {}
    path.write_text(json.dumps(dict(before,**result),indent=2),encoding="utf8")
    for k,x in result.items():
        print(k,x["n"],x["rev"],x["all"])


if __name__=="__main__":
    main()
