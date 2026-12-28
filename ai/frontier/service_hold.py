"""方針戦の4通りを、本人が最初に切れた同じ局面だけで比較。新しい対局は行わない。"""
from itertools import product
import math
import numpy as np

from . import service_plan as p
from .balance import Z
from .service_results import verified

PASS=0xc000
KEEP=PASS+1
TO=PASS+2
NONE,DIFFERENT,USE,HOLD=range(4)
FIELDS="group start seat person status phase mode local later free immediate wait never".split()
K={k:i for i,k in enumerate(FIELDS)}


def opportunity(line,person):
    """種目変更も見送りも手数を消費しない。宣言権は各1回、同手番の連続なし。"""
    ply=local=0
    phase=1
    for j,t in enumerate(line):
        if t<=PASS:
            ply+=1
            local+=1
        elif (1 if ply%2 else -1)==person:
            return j,phase,local
        elif t>=TO:
            phase+=1
            local=0
    return None


def classify(lines,person):
    pos=[opportunity(t,person) for t in lines]
    if not any(pos):return NONE,0,0
    if not all(k==pos[0] for k in pos):return DIFFERENT,0,0
    j,ph,loc=pos[0]
    if not all(np.array_equal(t[:j],lines[0][:j]) for t in lines):
        return DIFFERENT,0,0
    a,b,c,d=[t[j] for t in lines]
    if b<TO or d!=KEEP or (loc<31 and c!=KEEP) or ph not in (1,2):
        raise ValueError("変更方針の対応")
    return USE if a>=TO else HOLD,ph,loc


def records():
    meta,_=verified("policy")
    stage=p.BY_NAME["policy"]
    out=[]
    for file,(group,n,_) in stage.blocks():
        with np.load(p.GAMES/stage.tag/file,allow_pickle=False) as data:
            x=data["x"]
            off,moves=data["offsets"],data["moves"]
            for ids in np.argsort(x[:,25]).reshape(n*3,16):
                y=x[ids]
                if (not np.array_equal(y[:,0],np.arange(16)) or (y[:,4]==9).any() or
                        not (y[:,1:3]==y[0,1:3]).all()):
                    raise ValueError("割付又は打切り")
                start,seat=map(int,y[0,1:3])
                pair=[]
                for person in (1,-1):
                    indices=np.arange(4)*(4 if person==1 else 1)
                    lines=[moves[off[i]:off[i+1]] for i in ids[indices]]
                    status,phase,local=classify(lines,person)
                    mode=(start+phase-1)%3 if phase else -1
                    used=person in (y[0,28],y[0,31])
                    if (status==USE and not used) or (status==NONE and used):
                        raise ValueError("宣言の照合")
                    score=(1+y[indices,3]*person)/2
                    pair.append([stage.groups.index(group),start,seat,person,status,phase,mode,local,
                                 int(used and status==HOLD),*score])
                out.append(pair)
    a=np.array(out,float)
    if a.shape!=(540,2,len(K)):raise ValueError("比較数")
    return a,meta


def metric(z,keep,group):
    """比の線形化で種ごとの両席をまとめる。各層に同数の種が入る割付専用。"""
    den=keep.sum(axis=1)
    n=int(den.sum())
    if not n:return None
    num=(z*keep).sum(axis=1)
    ratio=float(num.sum()/n)
    influence=num-ratio*den
    cells=[influence[group==g] for g in np.unique(group)]
    if min(map(len,cells))<2 or len(set(map(len,cells)))!=1:
        raise ValueError("層の大きさ")
    se=math.sqrt(sum(len(x)*x.var(ddof=1) for x in cells))/n
    return dict(mid=ratio,lo=ratio-Z*se,hi=ratio+Z*se)


def analyze(a):
    col=lambda k:a[:,:,K[k]]
    group=((col("group")*3+col("start"))*2+col("seat"))[:,0]
    free,now,never=[col(k) for k in ("free","immediate","never")]
    def one(mask):
        m=lambda z:metric(z,mask,group)
        return dict(n=int(mask.sum()),seeds=int(mask.any(axis=1).sum()),
                    later=int(col("later")[mask].sum()),free=m(free),immediate=m(now),
                    wait=m(col("wait")),never=m(never),immediate_minus_free=m(now-free),
                    free_minus_never=m(free-never),immediate_minus_never=m(now-never),
                    same_result_immediate=int(((now==free)&mask).sum()))
    use=col("status")==USE
    hold=col("status")==HOLD
    return dict(seeds=len(a),persons=2*len(a),no_chance=one(col("status")==NONE),
                different=one(col("status")==DIFFERENT),all=one(np.ones_like(hold)),
                use=one(use),hold=one(hold),
                by_mode=[dict(mode=m,phase=ph,use=one(use&(col("mode")==m)&(col("phase")==ph)),
                             hold=one(hold&(col("mode")==m)&(col("phase")==ph)))
                         for m,ph in product(range(3),(1,2))])


def main():
    if p.POLICIES!=(0,1,3,4):raise ValueError("方針の順")
    data,meta=records()
    report=analyze(data)
    path=p.REPORT/"assess-policy.json"
    original=p.read(path)
    if original["source"]!=p.sha(p.REPORT/"policy.json") or meta["games"]!=8640:
        raise ValueError("元の報告")
    for key,row in zip(("free","immediate","wait","never"),original["result"]["payoff"]):
        if abs(row[0]["mid"]-report["all"][key]["mid"])>1e-9:
            raise ValueError("先後の集計")
    p.write(p.REPORT/"first-choice-policy.json",dict(source=p.sha(path),result=report),freeze=True)
    print([(k,report[k]["n"]) for k in ("no_chance","different","use","hold")])


if __name__=="__main__":main()
