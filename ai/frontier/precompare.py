"""着手前の4枝を2系列以上で比較する。1局を複数回数えない。
例: python -m frontier.precompare due-a due-b --report deadline
"""
import argparse
import hashlib
import numpy as np
from .arena import read,sha
from .balance import moments,clustered_moments
from .evidence import store
from .initiative import report,BASE,I,ACTIONS
from .measure import C


def load(tag):
    summary=report(tag)
    spec=summary["config"]
    files=[]
    positions=[]
    verified=[]
    outcomes=[]
    for path in sorted((BASE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        with np.load(path,allow_pickle=False) as file:
            src,ev=file["src"],file["events"]
        if not np.array_equal(x[:,0],np.arange(len(x))) or len(x)!=4*len(ev):
            raise ValueError("枝の順序が違います")
        for j,(scene,(file,uid)) in enumerate(zip(ev,src,strict=True)):
            start=int(scene[I["start"]])
            side=int(scene[I["side"]])
            token=int(scene[I["token"]])
            line=lines[4*j][:token]
            if not all(np.array_equal(other[:token],line) for other in lines[4*j+1:4*j+4]):
                raise ValueError("別の手順を比較しています")
            block=x[4*j:4*j+4]
            if not (block[:,C["start"]]==start).all() or not (block[:,C["a_first"]]==int(side==int(start!=0))).all():
                raise ValueError("得点の向きが違います")
            verified.append((int(file),int(uid),token,hashlib.sha256(line.tobytes()).hexdigest()))
        files.append(dict(file=path.name,sha256=sha(path)))
        positions.extend(ev)
        outcomes.append(x)
    x=np.concatenate(outcomes)
    y=np.where(x[:,C["a_first"]],x[:,C["result"]],-x[:,C["result"]])
    points=np.where(x[:,C["reason"]]==9,np.nan,(y.astype(float)+1)/2).reshape(-1,4)
    return dict(tag=tag,config=spec,files=files),np.array(positions),verified,points


def game_means(y,group):
    """第一軸の局番号ごとに先に平均する。局内の各形勢帯が同じ重み。"""
    keys,inverse,n=np.unique(group,return_inverse=True,return_counts=True)
    g=np.zeros((len(keys),*y.shape[1:]),float)
    np.add.at(g,inverse,y)
    return g/n.reshape((-1,)+(1,)*(g.ndim-1))


def paired(p,groups):
    """(局面,モデル,枝) 。元の対局を等重み、同じ局に2系列を当てた差も対で扱う。"""
    keep=np.isfinite(p).all(axis=(1,2))
    out=dict(sampled=len(p),cut=int((~keep).sum()),n=int(keep.sum()),games=len(np.unique(groups[keep])))
    if not keep.any():
        return out
    g=game_means(p[keep],groups[keep])
    def compare(y):
        a,b,c,d=y.T
        return dict(points={k:float(v.mean()) for k,v in zip(ACTIONS,y.T)},
                    now=moments(a-b),delay=moments(b-a),holding=moments(b-c),freedom=moments(d-c),
                    wait_wins=float((b>a).mean()),switch_wins=float((a>b).mean()))
    out.update(models=[compare(y) for y in g.transpose(1,0,2)],pooled=compare(g.mean(1)))
    diff=g[:,:,0]-g[:,:,1]
    paid=(g[:,:,1]-g[:,:,2])
    out.update(switch_better=int((diff>0).all(1).sum()),
               wait_better=int((diff<0).all(1).sum()),
               opposite=int(((diff.max(1)>0)&(diff.min(1)<0)).sum()),
               holding_better=int((paid>0).all(1).sum()),
               rescue=int(((g[:,:,0]==1)&(g[:,:,1]==0)).all(1).sum()),
               waited_rescue=int(((g[:,:,1]==1)&(g[:,:,0]==0)).all(1).sum()))
    return out


def analyze(tags):
    rows=[load(k) for k in tags]
    configs,e,verified,_=rows[0]
    setting=configs["config"]
    def shared(c):
        return {k:v for k,v in c.items() if k not in ("tag","checkpoints","net","opponent","threads")}
    if any(shared(c["config"])!=shared(setting) or not np.array_equal(e,z) or ids!=verified for c,z,ids,_ in rows[1:]):
        raise ValueError("抽出条件または出発局面が異なります")
    if len({tuple(c["config"]["checkpoints"]) for c,*_ in rows})!=len(tags):
        raise ValueError("同じ重みのモデルが重複")
    p=np.stack([x[-1] for x in rows],1)
    group=e[:,I["game"]]
    data=dict(models=[x[0] for x in rows],games=4*p.shape[0]*len(tags),cells={})
    # 序盤は別の元対局が同じ開始、同じ局面までの全手順を共有し得る。
    # 手順IDと開始が一致したものを1群と置く感度分析を併記する。
    ids=np.array([str(int(start))+"-"+v[3] for start,v in zip(e[:,I["start"]],verified)])
    all_covered=True
    for key,totals in setting["totals"].items():
        phase,window,risk=map(int,key.split("/"))
        m=(e[:,I["phase"]]==phase)&(e[:,I["window"]]==window)&(e[:,I["risk"]]==risk)
        a=paired(p[m],group[m])
        eligible=m & np.isfinite(p).all(axis=(1,2))
        a["history"]=clustered_moments((p[eligible,:,0]-p[eligible,:,1]).mean(1),ids[eligible])
        if a["sampled"]!=totals["possible"]:
            all_covered=False
        available=totals["possible"]/totals["active"] if totals["active"] else None
        a.update(**totals,availability=available)
        for measure,attr in [("opportunity","switch_better"),("cost","wait_better")]:
            a[measure]=available*a[attr]/a["games"] if a["games"] else (0. if available==0 else None)
        data["cells"][key]=a
    if setting["deadline"]:
        if not all_covered:
            raise ValueError("期限後は全局の各形勢帯から1手ずつ必要です")
        data["deadline"]=paired(p,group)
        data["deadline"]["distinct_histories"]=len(np.unique(ids))
        data["by_start"]=[]
        for k in range(3):
            m=e[:,I["start"]]==k
            data["by_start"].append(paired(p[m],group[m]))
    return data


def show(k,d):
    print(k,d["n"],"scenes",d["games"],"games",end=" ")
    if d["n"]:
        print("delay/hold/free pp",*[[round(v[f]["value"]*100,1) for f in ("delay","holding","freedom")]
                                              for v in d["models"]],"early/late/opposite",d["switch_better"],d["wait_better"],d["opposite"])
    else: print()


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--report")
    o=p.parse_args()
    if len(o.tags)<2:
        p.error("異なる2系列以上を指定してください")
    out=analyze(o.tags)
    for k,z in out["cells"].items():
        show(k,z)
    if "deadline" in out:
        show("all",out["deadline"])
        for k,z in enumerate(out["by_start"]): show(k,z)
    if o.report: store("initiative-"+o.report,out)


if __name__=="__main__":
    main()
