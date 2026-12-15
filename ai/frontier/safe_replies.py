"""1マスに絞られた後の全ての短期安全手を、同じ元局面から再生。"""
import argparse
import json
from pathlib import Path
import numpy as np

from .arena import prepare,sha
from .evidence import store
from .narrow import BASE,WEIGHTS,plan,replay,interval95
from .train import check_stop


def expand(records):
    new=[]
    for r in records:
        m=r["branches"]["S"]
        turns=sorted(r["safe"])
        arms={str(i):m+v for i,v in enumerate(turns)}
        if not turns or len(set(tuple(v) for v in turns))!=len(turns) or r["branches"]["R"] not in arms.values():
            raise ValueError("指定応手が見当たりません")
        pick=list(arms.values()).index(r["branches"]["R"])
        new.append(dict(r,branches=arms,old=pick))
    return new


def estimates(z,old):
    """各行がA50とB52。初めに絞った側の成績。安全な応手の選択は防御側が最小化。"""
    z=np.asarray(z,dtype=float)
    if z.shape[0]!=2 or z.ndim!=2 or not (0<=old<z.shape[1]) or not np.isin(z,[0,.5,1]).all():
        raise ValueError("応手の得点")
    pair=np.arange(2)
    picks=z.argmin(1)
    return dict(R=z[:,old],uniform=z.mean(1),transfer=z[pair,picks[::-1]],
                oracle=z.min(1),weak=z.max(1),best=picks)


def data(r,votes,old):
    a=[np.array([x[str(i)]["score"] for i in range(len(r["branches"]))]) for x in votes]
    missing=any(v["cut"] for x in votes for v in x.values())
    prior=[s["R"] for s in old]
    d=dict(group=r["band"],k=len(r["branches"]),known=r["known"],phase=r["phase"],can_change=r['can_change'])
    d["replicated"]=all(votes[i][str(r["old"])]==v for i,v in enumerate(prior))
    # 探索バッチのサイズで丸めが異なり得る。新しく同時に再生したRを基準とする。
    d["cut"]=missing or any(x[arm]["cut"] for x in old for arm in ("S","D","R"))
    if d["cut"]:
        return d
    result=estimates(a,r["old"])
    for code in ("D","S","R"):
        result["old"+code]=np.array([x[code]["score"] for x in old])
    d.update({k:v.tolist() for k,v in result.items()})
    return d


def report(allrows):
    def detail(q):
        valid=[v for v in q if not v["cut"]]
        n=len(q)
        if not valid:
            return dict(n=n,cut=n)
        out=dict(n=n,cut=n-len(valid),replicated=sum(v["replicated"] for v in q),
                 responses=sum(v["k"] for v in q))
        def values(key):
            return np.array([r[key] for r in valid])
        out.update(ranksAgree=int(np.sum(np.diff(values("best"),axis=1)==0)),
                   changes=int(np.sum(np.any(values("weak")!=values("oracle"),axis=1))))
        for label,baseline in (("R","oldR"),("oldS","oldD"),("R","oldD"),("uniform","oldD"),
                               ("transfer","oldD"),("oracle","oldD"),("weak","oldD"),("oracle","R"),
                               ("transfer","R")):
            x=values(label)-values(baseline)
            z=x.mean(1)
            out[label+"_"+baseline]=dict(avg=interval95(z),nets=x.mean(0).tolist(),
                outer=[float((z.sum()+sgn*out["cut"])/n) for sgn in (-1,1)])
        return out
    rows={}
    for name,set_ in (("all",allrows),("unresolved",[v for v in allrows if not v["known"]]),
                      ("known",[v for v in allrows if v["known"]])):
        rows[name]=detail(set_)
        for group in ("ahead","behind","unclear"):
            rows[name+"_"+group]=detail([v for v in set_ if v["group"]==group])
        for size in (False,True):
            rows[name+("_multi" if size else "_single")]=detail([v for v in set_ if (v["k"]>1)==size])
    return rows


def run(tag,key,sims,cpu,seed,dump):
    path,d=plan(tag,key)
    objects=expand(d["records"])
    spec={**d,"records":objects}
    base=BASE/(tag+"-"+key+"-replies.json")
    if not base.exists():
        base.write_text(json.dumps(spec),encoding="utf8")
    if json.loads(base.read_text(encoding="utf8"))!=spec:
        raise ValueError("別の順番で応手を選んでいます")
    answers={}
    for m in WEIGHTS:
        check_stop()
        first=replay(tag,key,m,path,d,sims,cpu,seed)
        second=replay(tag,key+"-replies",m,base,spec,sims,cpu,seed)
        answers[m]=(first,second)
    rows=[data(r,[b["answers"][i] for _,b in answers.values()],[a["answers"][i] for a,_ in answers.values()])
          for i,r in enumerate(objects)]
    table=report(rows)
    inputs={k:[{t:v for t,v in u.items() if t!="answers"} for u in both] for k,both in answers.items()}
    for label in ("all","unresolved","unresolved_multi","known"):
        x=table[label]
        print(label,x["n"],x["replicated"],x["cut"],*(round(x[k+"_oldD"]["avg"]["value"]*100,2)
              for k in ("R","uniform","transfer","oracle")))
    if dump:
        store(f"safe-{tag}-{key}-{sims}",dict(inputs=inputs,hash=sha(base),results=table,rows=rows))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--cpu",type=int,default=2,choices=range(1,5))
    p.add_argument("--sims",nargs="+",type=int,default=[8,64],choices=(8,64))
    p.add_argument("--report",action="store_true")
    a=p.parse_args()
    prepare(a.cpu)
    for sims in a.sims:
        run("pure","wave",sims,a.cpu,2167594,a.report)
