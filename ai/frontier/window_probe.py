"""初手に切り返せる手を保証する条件で、β1のどの宣言が消えるか。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
import numpy as np

from .arena import STORE,read,save,sha
from .core import WINDOW,ROOT,KEEP,TO,State,lib,rules
from .design import window
from .evidence import store,files
from .measure import C
from .train import low_priority,check_stop

SRC=ROOT/"proof/reply-window.mjs"
DEST=ROOT/"data"/"window-probe"
FIELDS="moves possible sites safe guards win selected".split()


def questions():
    rows=[]
    ruleset=window()
    totals=[0]*3
    for source in sorted((STORE/"pure").glob("*.npz")):
        cfg,x,lines=read(source)
        key=list(cfg["rules"]).index("wave")
        if not np.array_equal(rules(**cfg["rules"]["wave"]),rules(**ruleset["wave"])):
            raise ValueError("対照がβ1ではありません")
        for i,(v,line) in enumerate(zip(x,lines,strict=True)):
            if v[0]!=key:continue
            start=int(v[C["start"]])
            totals[start]+=1
            if v[C["phases"]]==1:continue
            j=int(np.flatnonzero(line>=TO)[0])
            if j+1==len(line) or line[j]!=TO+(start+1)%3 or line[j+1]>=KEEP:
                raise ValueError("最初の1手の特定ができません")
            rows.append(dict(id=len(rows),start=start,line=line[:j+1].tolist(),after=int(line[j+1]),
                             origin=[source.name,i],turns=int(v[C["len1"]])))
    if totals!=[1800]*3:raise ValueError("母数")
    return rows


def at(ru,row):
    p=State(row["start"],ru)
    for m in row["line"][:-1]:
        if m==KEEP and p.info()["stage"]==0:continue
        if m not in p.moves():raise ValueError("再生失敗")
        p.apply(m)
    if p.info()["ply"]!=row["turns"]:raise ValueError("手数")
    return p


def verify(batch,output):
    template=window()
    ua,strict=map(lambda k:rules(**template[k]),("u","a"))
    for r,row in zip(batch,output,strict=True):
        if len(row)!=8 or row[0]!=r["id"]:raise ValueError("照合する棋譜")
        _,moves,possible,sites,safe,guards,win,selected=row
        if not (0<=guards<=sites<=possible<=moves and 0<=guards<=safe<=possible and
                0<=win and win+possible<=moves and 0<=selected<4):
            raise ValueError("応手の件数")
        if (at(strict,r).info()["stage"]==1)!=(possible>0):raise ValueError("Aの変更条件が不一致")
        p=at(ua,r)
        if p.info()["stage"]!=1:raise ValueError("Uの初回")
        p.apply(r["line"][-1])
        # チェスへ入れない囲碁で駒の種類をまとめるC++版では、地点単位で照合。
        locations=set()
        for m in p.moves():
            t=p.copy()
            t.apply(m)
            if t.info()["stage"]==1:
                v=int(m)
                locations.add(v if v==0xc000 else (v&63 if v>=0x8000 else v&4095))
        if len(locations)!=sites:raise ValueError(("Uの応手が不一致",r["id"],sites,len(locations)))


def run(task):
    batch,src,proof,check=task
    check_stop()
    payload=''.join(json.dumps([r["id"],r["start"],r["line"],r["after"]])+"\n" for r in batch)
    cfg=dict(digest=hashlib.sha256(payload.encode()).hexdigest(),sources=src,proof=proof)
    path=DEST/(str(batch[0]["id"])+"-"+cfg["digest"][:10]+".npz")
    if not path.exists():
        if check:raise ValueError("欠番")
        p=subprocess.run(["node",str(SRC)],cwd=ROOT,text=True,encoding="utf8",input=payload,capture_output=True)
        if p.returncode:raise ValueError(p.stderr[-880:])
        a=np.array([json.loads(z) for z in p.stdout.splitlines()],np.int32)
        verify(batch,a)
        save(path,cfg=json.dumps(cfg),x=a)
    with np.load(path) as z:
        if json.loads(str(z["cfg"]))!=cfg:raise ValueError("照合元の変化")
        x=z["x"]
    verify(batch,x)
    print(batch[0]["id"],len(x),flush=True)
    return x


def summarize(rows,table):
    if len(rows)!=len(table):raise ValueError("母数")
    out=[]
    for start in range(3):
        mask=np.array([q["start"]==start for q in rows])
        if not np.any(mask):continue
        a=table[mask]
        ids,moves,hits,sites,safe,guards,wins,used=a.T
        some=hits>0
        def example(z):
            return [dict(**rows[i],counts=dict(zip(FIELDS,a[j,1:].tolist()))) for j,i in
                    [(k,ids[k]) for k in np.flatnonzero(z)[:3]]]
        def qt(v):
            return np.quantile(v,[.25,.5,.75]).tolist() if len(v) else []
        out.append(dict(start=start,n=len(a),available=int(some.sum()),
                        zero=int((~some).sum()),zero_but_win=int(((~some)&(wins>0)).sum()),
                        no_safe=int((some&(safe==0)).sum()),one_safe=int((guards==1).sum()),
                        many=int((guards>1).sum()),selected=[int((used==i).sum()) for i in range(4)],
                        locations=qt(sites[some]),safe_sites=qt(guards[some]),share=qt((hits/moves)[some]),
                        exclusions=example(~some),cons=example(some&(safe==0))))
    return out


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--verify",action="store_true")
    p.add_argument("--threads",type=int,default=1,choices=(1,2,3))
    o=p.parse_args()
    if not WINDOW:p.error("FRONTIER_WINDOW=1")
    low_priority()
    rows=questions()
    src=dict(dll=Path(lib._name).name,inputs=files(STORE/"pure"))
    inputs=[SRC,ROOT.parent/"apps/web/src/study/read.ts",ROOT.parent/"apps/web/src/study/study-move.ts",
            *sorted((ROOT.parent/"packages/engine/src").glob("*.ts"))]
    proof=hashlib.sha256(b"".join(p.read_bytes() for p in inputs)).hexdigest()
    jobs=[(rows[i:i+180],src,proof,o.verify) for i in range(0,len(rows),180)]
    with ThreadPoolExecutor(o.threads) as pool:
        a=np.concatenate(list(pool.map(run,jobs)))
    if not np.array_equal(a[:,0],np.arange(len(rows))):raise ValueError("行のずれ")
    results=summarize(rows,a)
    for r in results:
        print({k:v for k,v in r.items() if k not in ("exclusions","cons")})
    if o.report:store("window-probe",dict(source=src,proof=proof,results=results))


if __name__=="__main__":
    main()
