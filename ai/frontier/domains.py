"""種目によって学習時点だけを替えた対戦。探索量と専門性を分ける。"""
import argparse

import numpy as np

from .arena import STORE, sha
from .core import ROOT
from .contrast import read
from .evidence import files,store
from .precision import validate
from .specialists import TEAMS,assess,contrast

PAIRS={
    "1-0":["lab/school-b/s052","lab/seed-b/s010"],
    "2-0":["lab/school-a/s050","lab/seed-b/s010"],
    "1-3":["lab/school-b/s052","lab/school-b/s013"],
}


def metrics(x,modes):
    """第1プレイヤーの得点率。席と開始は均等。打切りは両端で評価。"""
    valid=x[:,4]!=9
    scores=.5+.5*np.where(x[:,2]>0,x[:,3],-x[:,3]).astype(float)
    if not np.isin(scores[valid],[0.,.5,1.]).all():
        raise ValueError("終局時の得点")
    def end(v):
        p=np.where(valid,scores,v)
        return contrast([(.5/len(modes),p[(x[:,1]==m)&(x[:,2]==j)]) for m in modes for j in (0,1)])
    low,high=end(0.),end(1.)
    return dict(low=low,high=high,point=low["value"]>=.45-1e-12 and high["value"]<=.55+1e-12,
                interval=low["lo"]>.45 and high["hi"]<.55)


def skill(x):
    if set(x[:,5][x[:,4]!=9])!={0,1,2} or (x[:,5][x[:,4]!=9]!=x[:,1][x[:,4]!=9]).any():
        raise ValueError("単体のみ")
    rows=[metrics(x,[m]) for m in range(3)]
    values=[k["low"]["value"] for k in rows]
    gap=float(np.ptp(values))
    return dict(starts=rows,passed=min(k["low"]["lo"] for k in rows)>.5,points=values,gap=gap,
                comparable=gap<=.10+1e-12,cut=int(sum(x[:,4]==9)))


def choose(rows):
    if set(rows)!=set(PAIRS):raise ValueError("候補不足")
    valid=[k for k in PAIRS if rows[k]["passed"]]
    return min(valid,key=lambda k:(round(rows[k]["gap"],12),-min(rows[k]["points"])),default=None)


def check_config(cfg,names):
    if (cfg["nets"]!=names or cfg["checksums"]!=[sha(ROOT/"models"/(k+".pt")) for k in names] or
            len(set(cfg["checksums"]))!=2 or cfg["sims"]!=16 or cfg["consult"] or cfg["pro"] or
            not cfg["full_reads"] or not cfg["paired_variants"] or cfg["noise_plies"]!=12 or
            cfg["noise"]!=1 or cfg.get("features")!="cycle-2" or cfg.get("width",16)!=16 or np.any(cfg["focus"])):
        raise ValueError("探索設定かモデルが違います")


def singles(tag,n,pair=None):
    variants,env,data=read(tag)
    if list(variants)!=["single"] or variants["single"]["changes"]:
        raise ValueError("単体種目")
    validate(env,data,1,n)
    if set(env)!=(set(PAIRS) if pair is None else {"0-1"}):
        raise ValueError("組数")
    rows={}
    for k,v in data.items():
        settings=env[k]["settings"]
        if "domains" in settings or settings.get("cpu",0)!=(2 if pair is None else 0):
            raise ValueError("比較対象")
        check_config(settings,PAIRS[k if pair is None else pair])
        rows[k]=skill(v)
    return dict(rules=variants,env=env,files=files(STORE/tag),rows=rows,selected=choose(rows) if pair is None else pair)


def routes(folder,group):
    roles=[int(n) for n in group.split("-")]
    total=np.zeros((2,3,2),np.int64)
    for path in sorted(folder.glob(group+"-*.npz")):
        with np.load(path,allow_pickle=False) as d:
            calls=d["routing"]
            if calls.shape!=total.shape or (calls<0).any() or calls.sum()!=int(d["evals"]):
                raise ValueError("割当の数が一致しません")
            total+=calls
    for side,role in enumerate(roles):
        for m in range(3):
            actual=int(m==role)
            if not total[side,m,actual] or total[side,m,1-actual]:
                raise ValueError("専門の計算の割り付けが不正")
    return total.tolist()


def inspect(tag,pair,n):
    if pair not in PAIRS:raise ValueError("専門の重みを選べません")
    variants,env,data=read(tag)
    groups=[f"{a}-{b}" for a,b in TEAMS]
    if set(groups)!=set(data):raise ValueError("専門の組み合わせ")
    routes_by_pair={}
    standardized={}
    for g in groups:
        cfg=env[g]["settings"].copy()
        if cfg.pop("domains")!=[int(n) for n in g.split("-")] or cfg.get("cpu"):
            raise ValueError("指定した専門と異なります")
        check_config(cfg,PAIRS[pair][::-1])
        standardized[g]=dict(env[g],settings=cfg)
        routes_by_pair[g]=routes(STORE/tag,g)
    validate(standardized,data,len(variants),n)
    scores={}
    for j,key in enumerate(variants):
        pairs={}
        for g in groups:
            x=data[g]
            part=x[x[:,0]==j]
            pairs[g]=dict(**assess(part,*map(int,g.split("-"))),bounds=metrics(part,range(3)))
        scores[key]=dict(pairs=pairs,point=all(p["bounds"]["point"] for p in pairs.values()),
                          interval=all(p["bounds"]["interval"] for p in pairs.values()))
    return dict(conditions=env,rules=variants,calls=routes_by_pair,files=files(STORE/tag),scores=scores)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--pilot",default="domain-pilot")
    p.add_argument("--confirm")
    p.add_argument("--tournament")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if o.tournament and not o.confirm:p.error("検証用の単体試験が必要")
    result=singles(o.pilot,360)
    selected=result["selected"]
    for k,z in result["rows"].items():
        print(k,z["cut"],np.round(100*np.array(z["points"]),2),z["passed"],z["comparable"])
    print("選考",selected,PAIRS.get(selected))
    name=o.pilot
    if o.confirm:
        if not selected:raise ValueError("検査を通過した候補なし")
        result["confirmation"]=singles(o.confirm,600,selected)
        z=result["confirmation"]["rows"]["0-1"]
        result["validated"]=z["passed"]
        result["comparable"]=z["comparable"] and result["rows"][selected]["comparable"]
        print("再測定",z["points"],result["validated"],result["comparable"])
        name=o.confirm
        if o.tournament:
            name=o.tournament
            result["tournament"]=inspect(name,selected,600)
            for k,z in result["tournament"]["scores"].items():
                print(k,z["interval"],[round(a["left"]["value"]*100,2) for a in z["pairs"].values()])
        tags=[o.pilot,o.confirm]+([o.tournament] if o.tournament else [])
        salts=[seed%0x1234567 for t in tags for entry in read(t)[1].values() for seed,_ in entry["blocks"]]
        if len(set(salts))!=len(salts):raise ValueError("データ間での乱数が重複")
    if o.report:store("domains-"+name,result)


if __name__=="__main__":
    main()
