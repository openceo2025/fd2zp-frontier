"""同じ開始・席・組・番号の指し直し。平均するときは共通の番号を残す。"""
import json
import os
from pathlib import Path
import time

import numpy as np

from .arena import FEATURES,VERSIONS,STORE,pack,prepare,read,save,sha
from .core import ROOT,State,lib,ptr,rules
from .evidence import files
from .graph_reads import eligible,predict
from .net import fast,load
from .play import Runner
from .reader import replay
from .train import check_stop,low_priority


def setup(arms,n,sims,seed,models):
    if n%2 or n<=0 or len(set(models))!=len(models) or not 1<=len(models)<=2 or not arms:
        raise ValueError("組、局数")
    for key,item in arms.items():
        t=State(item["start"],rules(**item["rule"]))
        for m in item["prefix"]:
            if m not in t.moves():raise ValueError(("不正な手順",key,m))
            t.apply(m)
        if t.info()["stage"]!=0:raise ValueError(("再開地点",key))
    return dict(arms=arms,n=n,sims=sims,seed=seed,nets=list(models),features=FEATURES,full_reads=True,
                weights=[sha(ROOT/"models"/(k+".pt")) for k in models],dll=Path(lib._name).name,
                consult=3,noise=1.,noise_plies=16,effort=[2000,6,1],pro=[5000,8,4],judge=[20000,10,16])


def jobs(cfg,offset,n):
    for i in range(offset,offset+n):
        for j,arm in enumerate(cfg["arms"].values()):
            # 一部の検査では1番目のモデルを必ず黒、2番目を必ず白に固定する。
            yield j,arm["start"],arm.get("a_first",i%2),3*i+arm["start"],arm["prefix"]


def play(cfg,nets,group):
    before=np.zeros(2,np.uint64)
    lib.ma_count(ptr(before))
    ru=[rules(**v["rule"]) for v in cfg["arms"].values()]
    for v in ru:v[23]=VERSIONS[cfg["features"]]
    batch=[(ru[i],i,m,a)for i,m,a,_,_ in group]
    size=len(batch)
    if size%2 or size>3072:raise ValueError(("バッチ数",size))
    r=Runner(max(192,size),2,int(os.getenv("FRONTIER_THREADS",6)),seed=cfg["seed"])
    if eligible(cfg):r.predict=predict
    lib.fr_research(r.h,cfg["seed"])
    lib.fr_full_reads(r.h,cfg["full_reads"])
    r.config(sims=cfg["sims"],m=16,noise_plies=cfg["noise_plies"],noise=cfg["noise"],keep=1,
             consult=cfg["consult"],effort=cfg["effort"],judge=3,nets=(0,len(nets)-1),max_ply=0)
    r.jobs(batch,loop=False)
    r.prefixes([v[-1]for v in group],[v[-2]for v in group],[-1]*size)
    x=r.run_all(nets,log=120)
    x=r.verdicts(x,effort=cfg["judge"],play=cfg["pro"])
    after=np.zeros_like(before)
    lib.ma_count(ptr(after))
    if after[1]!=before[1]:raise RuntimeError(("専用AIの応答",after-before))
    if len(x)!=size:raise ValueError("対局数の不一致")
    return dict(x=x,evals=r.evals,calls=after-before,**pack([r.line(i)for i in range(size)]))


def order(x,group):
    ids=np.argsort(x[:,25])
    if not np.array_equal(x[ids,25],np.arange(1,len(group)+1)):
        raise ValueError("番号が一致しません")
    if not np.array_equal(x[ids,:3],np.array([v[:3]for v in group])):
        raise ValueError("設定、開始、席が一致しません")
    if not np.isin(x[:,3],[-1,0,1]).all() or not np.all(x[:,9:12].sum(1)==x[:,8]):
        raise ValueError("結果、手数が一致しません")
    return ids


def check(cfg,group,x,lines,full):
    ids=order(x,group)
    if len(lines)!=len(ids):raise ValueError("棋譜の欠落")
    ru=[rules(**v["rule"])for v in cfg["arms"].values()]
    for j,i in enumerate(ids):
        a,m,_,salt,prefix=group[j]
        line=lines[i]
        if not np.array_equal(line[:len(prefix)],prefix):raise ValueError(("指定した序盤と不一致",a))
        if full or j<len(ru) or j+len(ru)>=len(ids):
            row=x[i]
            replay(ru[a],[m,0,0,(row[3]+1.)/2,row[4],row[8],row[5],row[7],row[9],row[10],0,salt],line)
    return x[ids].reshape((-1,len(ru),x.shape[1]))


def run(folder,cfg,budget,execute,full):
    low_priority()
    if execute:prepare()
    elif not full:raise ValueError("既存結果の確認では全棋譜再生")
    step=max(2,budget//len(cfg["arms"])//2*2)
    folder=STORE/folder
    batches=[]
    nets=None
    calls,evals=0,0
    for offset in range(0,cfg["n"],step):
        n=min(step,cfg["n"]-offset)
        file=folder/f"{offset:04d}-{n}.npz"
        group=list(jobs(cfg,offset,n))
        spec=dict(cfg,offset=offset,batch=n,keys=list(cfg["arms"]))
        check_stop()
        if not file.exists():
            if not execute:raise FileNotFoundError(file)
            if nets is None:nets=[fast(load(ROOT/"models"/(k+".pt"),"cuda")[0])for k in cfg["nets"]]
            t=time.monotonic()
            data=play(cfg,nets,group)
            order(data["x"],group)
            save(file,cfg=json.dumps(spec),**data)
            print(time.strftime("%F %T"),file.parent.name,file.name,len(group),"games",
                  round(time.monotonic()-t,1),"s",data["calls"],flush=True)
        settings,x,lines=read(file)
        if settings!=spec or list(settings["arms"])!=spec["keys"]:raise ValueError(("実験条件",file))
        with np.load(file,allow_pickle=False)as a:
            if a["calls"][1]!=0 or a["evals"]<=0:raise ValueError("探索の欠落")
            calls+=int(a["calls"][0])
            evals+=int(a["evals"])
        batches.append(check(cfg,group,x,lines,full))
    digests=files(folder)
    if len(digests)!=len(batches):raise ValueError("対象外の棋譜")
    return np.concatenate(batches),dict(config=cfg,files=digests,calls=calls,evals=evals)
