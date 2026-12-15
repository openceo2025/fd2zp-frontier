"""同一の棋譜から、実際に配る推論エンジンと PyTorch の出力・着手を比較。"""
import os
os.environ["CUDA_VISIBLE_DEVICES"]=""
import argparse
from collections import defaultdict
import json
import subprocess
import tempfile
from pathlib import Path
import numpy as np
import torch

from .arena import STORE, read, sha
from .core import State,rules,ROOT,lib,ptr,NPL,NGL,NPOL,KEEP,TO
from .challenger import predict
from .portable import read as model_from
from .edition import game_rules, edition


def replay(line):
    q=[]
    for move in line:
        if move<KEEP:
            q.append([int(move),None])
        elif move>=TO:
            q[-1][-1]=int(move)-TO
    return q


def select(o,ru):
    r=np.random.default_rng(o.seed)
    groups=defaultdict(list)
    for file in sorted((STORE/o.tag).glob("*.npz")):
        cfg,x,lines=read(file)
        if not np.array_equal(rules(**cfg["rules"][o.variant]),ru):
            raise ValueError("棋譜と版が違います")
        index=list(cfg["rules"]).index(o.variant)
        for row,line in zip(x,lines):
            if row[0]!=index or row[4]==9:
                continue
            phase=(line>=KEEP)
            for flag in (0,1):
                ids=np.flatnonzero(phase==flag)
                if len(ids):
                    groups[int(row[1]),flag].append(line[:r.choice(ids)])
    output=[]
    for start in range(3):
        for flag in (0,1):
            lines=groups[start,flag]
            for i,j in enumerate(r.choice(len(lines),o.n,replace=False)):
                sims=(8,8,64,64,256)[i%5]
                line=lines[j]
                turns=replay(line)
                case=dict(start=start,turns=turns,sims=sims)
                if flag:
                    case["last"]=turns.pop()[0]
                output.append((case,line))
    return output


def third(o,ru):
    """同じ実戦の第2種目3手目。着手前、宣言前、E3で変更後を一組で検査する。"""
    from .core import EVEN
    from .material import sources,data
    from .design import even
    if (not EVEN or not o.replies or o.tag!='pure' or o.variant!='wave' or
            not np.array_equal(ru,rules(**even()['even3'])) or o.n<5):
        raise ValueError("FRONTIER_EVEN=1, pure wave, E3, --replies, n>=5")
    src=sources()
    _,_,_,x,sizes=data(1,True)
    rng=np.random.default_rng(o.seed)
    pool=defaultdict(list)
    for g,((v,line),j,size) in enumerate(zip(src,np.cumsum(sizes)-sizes,sizes,strict=True)):
        if size<2:continue
        z=x[j+1]
        if z[0]!=3:raise ValueError('3手目')
        if (z[6]|z[7])&2 and (z[10]|z[11])&1:
            pool[int(v[1])].append((g,line[:int(z[4])+1]))
    out=[]
    for m,featured in enumerate([2094,3165,18]):
        pairs=dict(pool[m])
        chosen=[featured,*rng.choice([g for g in pairs if g!=featured],o.n-1,replace=False)]
        for i,g in enumerate(chosen):
            line=pairs[g]
            to=TO+(m+2)%3
            a=np.append(line,np.uint16(to))
            s=State(m,ru)
            for v in a:
                if v not in s.moves():raise ValueError(('宣言不一致',g,v))
                s.apply(v)
            if s.info()['phase']!=3:raise ValueError('最終種目')
            for stage,prefix in enumerate([a[:-2],a[:-1],a]):
                t=replay(prefix)
                case=dict(start=m,turns=t,sims=(8,8,64,64,256)[i%5],source=int(g),step=stage)
                if stage==1:case['last']=t.pop()[0]
                out.append((case,prefix))
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("variant")
    p.add_argument("--n",type=int,default=50)
    p.add_argument("--seed",type=int,default=801234)
    p.add_argument("--model")
    p.add_argument("--large",action="store_true")
    p.add_argument("--replies",action="store_true",help="枚数による切り返しに対応したWasm")
    p.add_argument("--third",action="store_true",help="E3が発動する最初の手を前後で検査")
    p.add_argument("--bin-dir")
    p.add_argument("--edition",help="検証する試験版。省略時は現行版")
    o=p.parse_args()
    if not o.model:
        o.model="lab/school-a/s050" if o.large else "lab/seed-b/s040"
    mod,coeff=("a50.wasm","a50.bin") if o.large else ("player.wasm","b40.bin")
    if o.replies:
        mod="reply-"+coeff.replace(".bin",".wasm")
    bin_dir=Path(o.bin_dir).resolve() if o.bin_dir else ROOT.parent/"apps"/"web"/"src"/"game"/"portable"
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    trial=edition(o.edition)
    ru=rules(**game_rules(trial))
    cases=third(o,ru) if o.third else select(o,ru)
    if o.large:
        ru[23]=2
    file=ROOT/"models"/(o.model+".pt")
    net,_=model_from(file)
    checker=predict(file)
    scores=np.zeros((len(cases),NPOL+2),np.float32)
    masks=np.zeros((len(cases),NPOL),bool)
    with tempfile.TemporaryDirectory(dir=ROOT/"data") as folder:
        job,output=(os.path.join(folder,k) for k in ("job.json","output.bin"))
        with open(job,"w",encoding="utf8") as f:
            json.dump(dict(trial=trial,cases=[c for c,_ in cases],assets=str(bin_dir),module=mod,weights=coeff),f)
        subprocess.run(["node",ROOT/"browser"/"verify.mjs",job,output],check=True)
        values=np.fromfile(output,"<f4").reshape(scores.shape)
    for i,(case,line) in enumerate(cases):
        s=State(case["start"],ru)
        for mv in line:
            s.apply(mv)
        moves=s.moves()
        if values[i,-1] not in moves:
            raise ValueError("Web推論の違法手")
        pl,gl=np.empty(NPL,np.uint64),np.empty(NGL,np.float32)
        lib.st_feat(s.h,ptr(pl),ptr(gl))
        _,pol,v=net.trunk(net.planes(torch.from_numpy(pl)).float(),torch.from_numpy(gl[None]))
        w=v[0,:3].softmax(0)
        scores[i,0]=float(w[0]-w[2])
        scores[i,1:-1]=pol[0].numpy()
        scores[i,-1]=lib.st_think(s.h,case["sims"],checker)
        masks[i,[lib.st_pol(s.h,m) for m in moves]]=True
        if (i+1)%50==0:
            print("照合",i+1,flush=True)
    diff=np.abs(values-scores)
    same=diff[:,-1]==0
    if not np.isfinite(diff).all() or diff[:,0].max()>.04 or diff[:,1:-1][masks].max()>.2:
        raise ValueError("移植精度が許容外")
    def measure(ids):
        ids=np.array(ids)
        a=diff[ids,0]
        b=diff[ids,1:-1][masks[ids]]
        return dict(n=len(a),equal=int(same[ids].sum()),value_mae=float(a.mean()),value_max=float(a.max()),
                    logit_mae=float(b.mean()),logit_max=float(b.max()))
    report=dict(settings=vars(o),trial=trial,model=sha(file),
                artifact={x:sha(bin_dir/x) for x in (mod,coeff)},
                all=measure([True]*len(cases)),by_mode=[measure([c["start"]==m for c,_ in cases]) for m in range(3)],
                by_depth={str(j):measure([c["sims"]==j for c,_ in cases]) for j in (8,64,256)},
                by_kind={k:measure([("last" in c)==b for c,_ in cases]) for k,b in (("move",False),("choice",True))})
    print(report["all"],report["by_kind"])
    if o.third:
        report["by_step"]={str(step):measure([c['step']==step for c,_ in cases]) for step in range(3)}
        report["sources"]=[c["source"] for c,_ in cases if not c["step"]]
        from .evidence import store
        store("transfer-e3-"+("a50" if o.large else "b40"),report)
        return
    prefix=("reply-" if o.replies else "")+("a50-" if o.large else "")
    path=ROOT/"data"/"insight"/f"transfer-{prefix}{trial['id']}.json"
    path.parent.mkdir(exist_ok=True,parents=True)
    path.write_text(json.dumps(report,indent=2,allow_nan=False),encoding="utf8")

if __name__=="__main__":
    main()
