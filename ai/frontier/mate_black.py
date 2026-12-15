"""白の昇格後、黒の1手目と3手目の候補を全て比較する。"""
import argparse
import json
from .mate import FILE,window,library,move,State,rules,GO,TO,np,c_longlong,byref,ptr,low_priority,WINDOW,CAP,LIMIT,store,check_stop,Tree,uci


def main():
    a=argparse.ArgumentParser()
    a.add_argument("--report",action="store_true")
    args=a.parse_args()
    if not WINDOW:a.error("FRONTIER_WINDOW=1")
    low_priority()
    f,signature=library()
    doc=json.loads(FILE.read_text(encoding="utf8"))
    q=next(r for r in doc["results"]["200000"] if r["placement"]=="Q@b7")
    cfg=rules(**window()["r"])
    out=np.empty(CAP,np.int32)
    tree=Tree()
    report=[]
    for pivot in (1,3):
        prefix=doc["opening"]+[q["token"],TO]+q["path"][:pivot]
        p=State(GO,cfg)
        for k in prefix:move(p,k)
        if p.info()["turn"]!=1 or len(p.moves())!=(20 if pivot==1 else 21):
            raise ValueError("黒の着手")
        hint=np.array(q["path"][pivot+1:],dtype="uint16")
        depth=11-pivot
        choices=[]
        for t in sorted(map(int,p.moves())):
            check_stop()
            path=np.array(prefix+[t],dtype=np.uint16)
            n=c_longlong()
            k=f(ptr(cfg),GO,ptr(path),len(path),ptr(hint),len(hint),1,depth,LIMIT,byref(n),ptr(out),len(out))
            if k<0 and k!=-5:raise ValueError(("探索",pivot,t,k))
            item=dict(token=t,move=uci(t),status=int(np.sign(k)),nodes=n.value)
            if k>0:
                item["root"]=tree.add(out[:k],depth)
            choices.append(item)
            print(pivot,uci(t),n.value,k,flush=True)
        report.append(dict(prefix=prefix,depth=depth,choices=choices))
    if args.report:
        store("mate-black",dict(solver=signature,limit=LIMIT,cap=CAP,rows=report,tree=tree.table))


if __name__=="__main__":
    main()
