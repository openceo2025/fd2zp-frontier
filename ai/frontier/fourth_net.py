"""リバーシで白の4手目が切り札になるか。既知の29手順と全幅木からの別67手順。"""
import argparse
import json
from pathlib import Path
import time

import numpy as np

from .arena import read,save,prepare,sha,verify
from .core import ROOT,State,REV,KEEP,TO,lib,rules
from .early import calculate,source
from .evidence import store
from .fourth import sources,SPEC
from .measure import C
from .narrow import run_net,verify_policy
from .net import fast,load
from .pressure import WEIGHTS
from .train import check_stop

SEED=941862
BRANCHES={"A":[TO],"B":[KEEP],"H":[KEEP],"D":[]}
DEST=ROOT/"data"/"fourth-net"


def sample():
    files,known=sources()
    rows=[r["prefix"] for r in known]
    used={tuple(k for k in row if k<KEEP) for row in rows}
    x=calculate(False)
    eligible=x[(x[:,1]==4)&(x[:,2]>=3)&(x[:,3]>0),7:]
    if len(eligible)!=264281 or len(used)!=29:raise ValueError("母数")
    # 先に木の順列を作り、既出手順を除いた先頭67本。
    order=np.random.default_rng(SEED).permutation(len(eligible))
    for i in order:
        key=tuple(map(int,eligible[i]))
        if key in used:continue
        s=State(REV,rules(**SPEC))
        row=[]
        for j,m in enumerate(key):
            if m not in s.moves():raise ValueError("不正な手順")
            s.apply(m)
            row.append(m)
            if j<3 and KEEP in s.moves():
                s.apply(KEEP)
                row.append(KEEP)
        if set(s.moves())!={TO,KEEP} or s.info()["turn"]!=0:
            raise ValueError("宣言の機会がありません")
        used.add(key)
        rows.append(row)
        if len(rows)==96:break
    records=[dict(prefix=r,actor=0,start=REV,branches=BRANCHES) for r in rows]
    return dict(reference=files,tree=source(),seed=SEED),records


def summarize(x,fire):
    score=.5-.5*x[:,C["result"]].astype(float).reshape(-1,4)
    good=(x[:,C["reason"]].reshape(-1,4)!=9)
    done=good.all(axis=1)
    n=len(done)
    out=dict(n=n,complete=int(done.sum()),fire=int(np.sum(fire)),cut=(~good).sum(axis=0).tolist())
    if not done.any():return out
    s=score[done]
    out.update(points=s.mean(axis=0).tolist(),score=score.tolist(),done=done.tolist(),
               actions=list(map(int,fire)),contrasts={})
    for key,i,j in (("now",0,1),("later",1,2),("choice",3,1),("vsNow",3,0)):
        delta=s[:,i]-s[:,j]
        lo=np.where(good,score,0)
        hi=np.where(good,score,1)
        out["contrasts"][key]=dict(value=float(delta.mean()),wins=int((delta>0).sum()),
            losses=int((delta<0).sum()),bounds=[float(np.mean(lo[:,i]-hi[:,j])),float(np.mean(hi[:,i]-lo[:,j]))])
    return out


def series(items,cfg,model,h,sims,threads,verify_all):
    file=ROOT/"models"/(WEIGHTS[model]+".pt")
    ru=dict(SPEC,hold2=h)
    meta=dict(model=model,hash=sha(file),rule=ru,sims=sims,cpu=threads,seed=27168541,
              dll=Path(lib._name).name,features="cycle-2",**{"selection":cfg})
    net=None
    data=[]
    decisions=[]
    parents={}
    for i in range(0,len(items),48):
        check_stop()
        part=items[i:i+48]
        settings=dict(meta,offset=i,records=part)
        path=DEST/f"{model}-h{h}-{sims}-{i}.npz"
        if not path.exists():
            if net is None:net=fast(load(file,"cpu")[0],False)
            save(path,cfg=json.dumps(settings),**run_net(settings,part,net))
        parents[path.name]=sha(path)
        spec,x,lines=read(path)
        if spec!=settings or len(x)!=len(part)*4 or len(lines)!=len(x):raise ValueError("棋譜が揃いません")
        for j,(row,line) in enumerate(zip(x,lines)):
            record=part[j//4]
            k=list(BRANCHES)[j%4]
            if int(row[C["job"]])!=j or row[2]!=0 or row[1]!=REV:raise ValueError("席順")
            if verify_all:
                verify(ru,row,line)
                verify_policy(rules(**ru),record,line,k)
            if k=="D":
                choice=int(line[len(record["prefix"])])
                if choice not in (KEEP,TO):raise ValueError("自由選択の記録なし")
                decisions.append(int(choice==TO))
        data.append(x)
    allrows=np.concatenate(data)
    result=dict(meta=meta,files=parents)
    for k,idx in (("known",slice(0,29)),("other",slice(29,None))):
        result[k]=summarize(allrows.reshape(-1,4,allrows.shape[-1])[idx].reshape(-1,allrows.shape[-1]),decisions[idx])
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--cpu",type=int,choices=[1,2,3,4],default=2)
    p.add_argument("--verify",action="store_true")
    p.add_argument("--report",action="store_true")
    p.add_argument("--smoke",action="store_true")
    o=p.parse_args()
    if o.report and not o.verify:p.error("検算を指定してください")
    prepare(o.cpu)
    spec,items=sample()
    t=time.time()
    results={}
    for sims in (8,64):
        for h in (3,0,5):
            for model in ("a50","b52"):
                key=f"{model}-h{h}-{sims}"
                r=series(items,spec,model,h,sims,o.cpu,o.verify)
                results[key]=r
                print(key,round(time.time()-t,1),*(round(100*r[k]["contrasts"]["now"]["value"],2) for k in ("known","other")),flush=True)
                if o.smoke:return
    if o.report:
        store("fourth-net",dict(selection=spec,order=list(BRANCHES),prefixes=[r["prefix"] for r in items],results=results))


if __name__=="__main__":main()
