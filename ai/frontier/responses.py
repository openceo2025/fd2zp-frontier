"""端末AIから見つけた白Bf4を対局で検査する。FRONTIER_EVEN=1。"""
import argparse
from collections import Counter
import math

import numpy as np

from .arena import STORE,read
from .core import EVEN,ONE,State,REV,KEEP,rules
from .cup import MODELS,NEXT
from .evidence import REPORT,read as json_file,store
from .matched import setup,run
from .queens import notation
from .train import low_priority


TAG="defense"
N=192
SEED=7671037
PAIRS=(MODELS[:1],MODELS,MODELS[1:],NEXT[:1])
OPTIONS=(("Pc3","Pe3","Kc3"),("Qb2","Kf4","Qf4","Rf4","Bf4","Nf4","Pf4","Nc5","Re3"),
         ("Rc1","Kd2","Kc5"))


def plan():
    if not EVEN or ONE:raise ValueError("FRONTIER_EVEN=1")
    rc=json_file(REPORT/"deflect.json")
    frozen=json_file(STORE/"frozen.json")
    if list(frozen)!=["reply15f4"] or rc["all"][1]["robust"]!=["Bf4"]:raise ValueError("指名の不一致")
    v=frozen["reply15f4"]
    if v["hold2"]!=15 or v["crown"]!=8 or v["spark"]!=4 or v["response"]!=1:
        raise ValueError("固定したルールと違います")
    main=rc["opening"]
    if list(map(notation,main))!=["Rc4","Pc3","Kc2","Qb2","Pd3"]:raise ValueError("序盤")
    arms={}
    for d,opts in zip(rc["all"],OPTIONS,strict=True):
        n=d["ply"]
        legal={m["move"]:m["x"]for m in d["cases"]}
        for k in opts:
            prefix=main[:n-1]+[legal[k]]
            s=State(REV,rules(**v))
            for m in prefix:
                if m not in s.moves() or s.info()["stage"]!=0:raise ValueError((prefix,m))
                s.apply(m)
            if s.info()["turn"]!=1 or s.info()["stage"]!=0:raise ValueError("黒の手番")
            arms[f"{n}-{k}"]=dict(start=REV,rule=v,prefix=prefix,a_first=1)
    return arms


def contrast(base,choice):
    def bounds(x):
        s=(1-x[:,3].astype(float))*.5
        miss=x[:,4]==9
        return np.column_stack([np.where(miss,0,s),np.where(miss,1,s)])
    a,b=bounds(base),bounds(choice)
    pair=(base[:,4]!=9)&(choice[:,4]!=9)
    d=(b[:,0]-a[:,0])[pair]
    dif=np.column_stack([b[:,0]-a[:,1],b[:,1]-a[:,0]])
    se=dif.std(0,ddof=1)/np.sqrt(len(dif))
    outer=dif.mean(0)+np.array([-1,1])*1.96*se
    return dict(n=len(base),paired=len(d),observed=float(d.mean())if len(d)else None,
                se=float(d.std(ddof=1)/math.sqrt(len(d)))if len(d)>1 else None,
                base=a.mean(0).tolist(),choice=b.mean(0).tolist(),worst=dif.mean(0).tolist(),
                band=outer.tolist(),up=int((d>0).sum()),down=int((d<0).sum()),
                endings=[int(np.sum((choice[:,4]!=9)&(choice[:,5]==m)))for m in range(3)])


def responses(path,arms):
    totals=[Counter()for _ in arms]
    for p in sorted((STORE/path).glob("*.npz")):
        cfg,x,lines=read(p)
        if list(cfg["arms"])!=list(arms):raise ValueError("手順の割付")
        lst=list(arms.values())
        for v,line in zip(x,lines,strict=True):
            j=int(v[0])
            i=len(lst[j]["prefix"])
            if line[i]>=KEEP:raise ValueError("着手の後から再開")
            totals[j][notation(int(line[i]))]+=1
    if not all(sum(k.values())==N for k in totals):raise ValueError("応手数")
    return totals


def collect(x,arms,answers):
    scores={}
    for n,opts in zip((2,4,6),OPTIONS,strict=True):
        j0=list(arms).index(f"{n}-{opts[0]}")
        for k in opts:
            key=f"{n}-{k}"
            j=list(arms).index(key)
            scores[key]=dict(**contrast(x[:,j0],x[:,j]),replies=dict(sorted(answers[j].items())))
    return scores


def execute(play,report):
    arms=plan()
    print("groups",len(PAIRS),"arms",len(arms),"games",len(PAIRS)*len(arms)*N)
    if not (play or report):return
    data=[]
    records=[]
    for q,pair in enumerate(PAIRS):
        cfg=setup(arms,N,32,SEED+100003*q,pair)
        path=f"{TAG}/{q}"
        x,history=run(path,cfg,960,play,report)
        if report:
            records.append(history)
            scores=collect(x,arms,responses(path,arms))
            data.append(scores)
            c=scores["4-Bf4"]
            print(pair,np.round(np.array(c["base"]+c["choice"]+c["worst"]+c["band"])*100,2))
    if report:
        store(TAG,dict(games=N*len(PAIRS)*len(arms),records=records,data=data,
                      primary=data[0]["4-Bf4"]["band"][0]>0,
                      same=all(k["4-Bf4"]["worst"][0]>0 for k in data[1:])))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--run",action="store_true")
    p.add_argument("--report",action="store_true")
    opt=p.parse_args()
    low_priority()
    execute(opt.run,opt.report)
