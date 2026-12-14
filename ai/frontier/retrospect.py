"""保存済み check5 の再集計。予測と終局結果、上限打ち切り、モデル組を分ける。"""
import argparse
import json
from pathlib import Path
import numpy as np
from .balance import gates,moments,point
from .core import ROOT
from .measure import C, a_side
from .scorecard import calibration


def read(path,index):
    with np.load(path,allow_pickle=False) as f:
        return f[f"arr_{index}"]


def recount(name="check5",index=2):
    source=ROOT/"data"/name
    saved=json.loads((ROOT/"reports"/(name+".json")).read_text(encoding="utf8"))
    baseline=saved["items"][index]
    out=dict(source=name,rule=baseline["rule"],index=index,levels={})
    def by_start(x,k):
        return [float(np.mean((x[x[:,C["start"]]==m,C[k]].astype(float)+1)/2)) for m in range(3)]
    for level in ("normal","weak","strong"):
        records={p.stem:read(p,index) for p in sorted(source.glob(level+"-*.npz"))}
        y=np.vstack(list(records.values()))
        estimates=by_start(y,"judged")
        if not np.allclose(estimates,[v[0] for v in baseline["first"][level]],atol=1e-6):
            raise ValueError("当時の表と対応していません")
        out["levels"][level]=dict(n=len(y),estimate=estimates,**point(estimates))
        if level!="normal":
            continue
        valid=y[:,C["reason"]]!=9
        t=y[valid]
        seen=y[:,C["seen"]]==1
        confident=seen & (np.abs(y[:,C["judged"]])>.8)
        completed=confident&valid
        errors=y[completed,C["result"]]*y[completed,C["judged"]]
        info=dict(all=len(y),fixed=int(seen.sum()),predicted=int(confident.sum()),played=int(completed.sum()),
                  agreed=int((errors>0).sum()),opposite=int((errors<0).sum()),draws=int((errors==0).sum()))
        out.update(including_cut=by_start(y,"result"),cut_lengths=sorted(set(map(int,y[~valid,C["plies"]]))),
                   balance=gates(y,C),confident=info,calibration=calibration(t))
        out["without"]={}
        for i in range(len(saved["nets"])):
            chunk=np.vstack([m for k,m in records.items() if str(i) not in k.split("-")[1:]])
            out["without"][str(i)]=[z["value"] for z in gates(chunk,C)["first"]]
        out["pairs"]={k:dict(estimated=by_start(m,"judged"),finished=[z["value"] for z in gates(m,C)["first"]])
                      for k,m in records.items()}
    pairs=[]
    for q,(a,b) in enumerate(((0,1),(0,2),(1,2))):
        x=np.vstack([read(path,index*3+q) for path in sorted(source.glob("duel-*.npz"))])
        mask=x[:,C["reason"]]!=9
        scores=a_side(x)
        afirst=x[:,C["a_first"]]>0
        start=x[:,C["start"]]
        own=start==np.where(afirst,a,b)
        first=(1+x[:,C["result"]])/2
        pairs.append(dict(all=moments(scores),cut=int((~mask).sum()),finished=moments(scores[mask]),
                          by_start=[moments(scores[mask&(start==m)]) for m in range(3)],
                          own_as_first=[moments(first[mask&own&seat]) for seat in (afirst,~afirst)],
                          first_mixed=moments(first[mask]),first_own=moments(first[mask&own])))
    out["specialty"]=pairs
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--name",default="check5")
    p.add_argument("--index",type=int,default=2)
    a=p.parse_args()
    result=recount(a.name,a.index)
    folder=ROOT/"reports"/"frontier-next"
    folder.mkdir(exist_ok=True)
    file=folder/f"recount-{Path(a.name).name}-{a.index}.json"
    file.write_text(json.dumps(result,allow_nan=False,ensure_ascii=False,indent=2),encoding="utf8")
    print(file)
    print(result["confident"])
    for x in result["specialty"]:
        print(x["cut"],[round(v["value"]*100,2) for v in x["by_start"]])


if __name__=="__main__":
    main()
