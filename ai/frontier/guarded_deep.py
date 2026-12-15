"""固定王の追加検査。既存の未確定だけを深く調べ、別の記録に出す。"""
import json
import numpy as np

from .arena import save,sha
from .evidence import store
from .guarded import KEYS,ROOT,combine,reference,solve,check_stop,low_priority


def run():
    folder=ROOT/"reports/frontier-next"
    base=folder/"guarded-fixed-pure-524288.json"
    old=json.loads(base.read_text(encoding="utf8"))
    samples,_,_,cfg=reference("pure",True)
    if any(old[k]!=v for k,v in cfg.items()):raise ValueError("探索条件")
    todo={}
    for k in ("plus3","open3","one3"):
        for item in old["results"][k]["rows"]:
            i=item["index"]
            if item["bound"][-1][0]==item["bound"][-1][1]:continue
            todo[k,i]=np.asarray(item["bound"])
    digest=sha(base)
    logs=[]
    for work in (2097152,20000000):
        for (k,i),a in todo.items():
            if a[-1,0]==a[-1,1]:continue
            check_stop()
            path=ROOT/"data/guarded"/"deep"/digest[:12]/str(work)/k/f"{i:05d}.npz"
            if not path.exists():
                result=solve(k,samples[i][3],work,fixed=True)
                save(path,sha=digest,x=result)
            with np.load(path,allow_pickle=False) as f:
                if str(f["sha"])!=digest:raise ValueError(k)
                result=f["x"]
            b=combine(a,result[:,:2])
            todo[k,i]=b
            print(k,i,work,b[-1],result[-1],flush=True)
            logs.append(dict(k=k,i=i,work=work,bound=b.tolist(),result=result.tolist()))
    for k,l in zip(KEYS,KEYS[1:]):
        for name,i in todo:
            if name==k and (l,i) in todo and (todo[k,i][:,0]>todo[l,i][:,1]).any():raise ValueError(i)
    store("guarded-deep",dict(parent=digest,results=logs))


if __name__=="__main__":
    low_priority()
    run()
