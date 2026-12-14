"""初手と応手の網羅試験の集計。分母は相異なる操作の数。"""
import argparse
from collections import defaultdict
import json
import re

from .debut import DIR,EVIDENCE,NAMES,read_games,notation
from .core import KEEP,PASS


def family(action):
    m=action[0]
    if m==PASS:
        return -1,64
    if m&0x8000:
        return (m>>6)&7,m&63
    return int(len(action)>1 and action[1]!=KEEP),(m>>6)&63


def rank(item):
    # 打切りを勝ち筋の根拠にしない。
    s=item["score"]
    if None in s:
        return (1,0,0,0,item["action"])
    return (0,-min(s),-sum(s),max(item["ply"]),item["action"])


def candidates(entries,n):
    order=sorted(entries,key=rank)
    seen=set()
    places=set()
    found=[]
    for phase in range(3):
        for row in order:
            if len(found)>=n:
                return found
            kind,at=family(row["action"])
            if row in found or None in row["score"]:
                continue
            if (phase<1 and kind in seen) or (phase<2 and at in places):
                continue
            # 全条件で勝てる手がまだあるなら、未達の手を多様性のために選ばない。
            if min(row["score"])<1 and any(min(v["score"])==1 for v in order
                                             if None not in v["score"] and v not in found):
                continue
            found.append(row)
            seen.add(kind)
            places.add(at)
    return found


def played(line,length):
    a=list(map(int,line[length:length+2]))
    if len(a)==2 and a[1]<KEEP:
        a.pop()
    return a


def panel(k,ids,items,record,games,leads,n):
    origin=ids[0]
    fixed=items[origin][2]
    if items[origin][3] or len(ids)<2:
        raise ValueError("基準の手がありません")
    def scores(i):
        return [None if y[i,4]==9 else (int(y[i,3])+1)/2 for y in record]
    free=[]
    for j,tag in enumerate(leads):
        g=games[j][origin]
        step=played(g,len(fixed))
        free.append(dict(tag=tag,action=step,name=notation(step),score=scores(origin)[j],ply=int(record[j][origin,8])))
    data=[]
    for i in ids[1:]:
        action=items[i][3]
        data.append(dict(action=action,name=notation(action),score=scores(i),ply=[int(x[i,8]) for x in record]))
    keys={tuple(v["action"]):v for v in data}
    selected=candidates(data,n) if not fixed else []
    for v in free:
        same=keys[tuple(v["action"])]
        v["repeat"]=same["score"][leads.index(v["tag"])]
    if not fixed:
        representative=keys[tuple(free[-1]["action"])]
        if representative not in selected:
            selected.append(representative)
    completed=[r for r in data if None not in r["score"]]
    grouped=[r for r in completed if min(r["score"])==1]
    losses=[r for r in completed if max(r["score"])==0]
    resilient=[r for r in completed if max(r["score"])<=.5]
    response=min(resilient or completed or data,key=lambda r:
                 (None in r["score"],max([v if v is not None else 2 for v in r["score"]]),
                  sum(v if v is not None else 2 for v in r["score"]),max(r["ply"]),r["action"]))
    sample=[games[i][next(id_ for id_ in ids[1:] if items[id_][3]==response["action"])].tolist()
            for i in range(len(leads))]
    blocked=[min((r["score"][j] for r in data if r["score"][j] is not None),default=None)
             for j in range(len(leads))]
    pattern=dict(n=len(data),complete=len(completed),unanimous_wins=len(grouped),
                 unanimous_loss=len(losses),unanimous_no_win=len(resilient),worst=blocked,
                 disagreement=sum(min(r["score"])==0 and max(r["score"])==1 for r in completed))
    return dict(mode=k[1],first=fixed,free=free,**pattern,shortlist=selected,
                **(dict(answer=response,example=sample) if fixed else {}),actions=data)


def analyze(tags,n):
    if not tags or len(tags)!=len(set(tags)):
        raise ValueError("試験名が空または重複")
    if not 1<=n<=10:
        raise ValueError("候補数が不正")
    plan=None
    x=[]
    games=[]
    env={}
    for tag in tags:
        new,cfg,hashes,r,l=read_games(tag)
        if new!=plan and plan is not None:
            raise ValueError("比較の初手が異なります")
        plan=new
        env[tag]=dict(settings=cfg,files=hashes)
        x.append(r)
        games.append(l)
    indices=defaultdict(list)
    for i,(key,mode,first,action) in enumerate(plan["items"]):
        indices[key,NAMES[mode],tuple(first)].append(i)
    groups={k:{m:[] for m in NAMES} for k in plan["rules"]}
    selected={k:{} for k in groups}
    for k,ids in indices.items():
        summary=panel(k,ids,plan["items"],x,games,tags,n)
        key,mode,first=k
        groups[key][mode].append(summary)
        if not first:
            selected[key][mode]=[a["action"] for a in summary["shortlist"]]
    return dict(tags=tags,inputs=env,n=n,rules=plan["rules"],reply=plan["reply"],selected=selected,groups=groups)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("name")
    p.add_argument("tags",nargs="+")
    p.add_argument("--n",type=int,default=3)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if not re.fullmatch(r"[-a-zA-Z0-9_]+",o.name):
        p.error("試験名")
    report=analyze(o.tags,o.n)
    path=(EVIDENCE if o.report else DIR)/("debut-"+o.name+".json")
    path.parent.mkdir(parents=True,exist_ok=True)
    if path.exists() and json.loads(path.read_text(encoding="utf8"))!=report:
        raise ValueError("別の計画で上書きしません")
    path.write_text(json.dumps(report,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n",encoding="utf8")
    for k,modes in report["groups"].items():
        for m,sets in modes.items():
            for r in sets:
                if r["first"]:
                    print(k,m,notation(r["first"]),r["n"],r["unanimous_no_win"],"reply",r["answer"]["name"],
                          r["answer"]["score"],"separate minima",r["worst"])
                else:
                    print(k,m,r["n"],"wins",r["unanimous_wins"],"disagree",r["disagreement"],
                          [s["name"] for s in r["shortlist"]])
    print(path)


if __name__=="__main__":
    main()
