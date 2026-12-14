"""リバーシの終盤。全手順で決着が不変か、1回任意の失着があっても勝てるか。"""
import argparse
import json
from pathlib import Path
import subprocess
import numpy as np
from deadline import AI,compile_exe
from frontier.core import State,rules,lib,PASS
from frontier.arena import STORE,read,sha
from frontier.train import low_priority


def turns(rule,st,line,result,left,boards):
    if rule["revkomi"] or rule["again"]:
        raise ValueError("通常のリバーシだけを扱います")
    frames=[]
    state=State(st,rules(**rule))
    for i,m in enumerate(line):
        if len(line)-i<=2*left and m<=PASS and lib.st_fixed(state.h):
            info=state.info()
            if info["mode"]!=2 or info["stage"]!=0:
                raise ValueError("最後の種目と不一致")
            b=state.board()
            if b.count('.')<=left:
                side=info["turn"]
                white=sum(1<<j for j,c in enumerate(b) if c.isupper())
                black=sum(1<<j for j,c in enumerate(b) if c.islower())
                bits=(black,white) if side else (white,black)
                if info["ply"]+2*b.count('.')>=400:
                    return []
                boards.setdefault(bits,len(boards))
                outcome=result if side==info["first"] else -result
                frames.append((boards[bits],outcome,bool(m==PASS),i))
        state.apply(m)
    return frames


def solve(exe,boards):
    data="".join(f"{a} {b}\n" for a,b in boards)
    res=subprocess.run([exe],input=data,text=True,capture_output=True,check=True)
    values=[tuple(map(int,line.split())) for line in res.stdout.splitlines()]
    if len(values)!=len(boards):
        raise ValueError("応答数が異なります")
    for v,r,s,mask,moves,save,win,strict in values:
        if not (-1<=r<=v<=s<=1 and moves>=1 and 0<=strict<=save<=moves and 0<=win<=save):
            raise ValueError("着手ごとの判定に矛盾があります")
        if not all(mask&(1<<(val+1)) for val in (v,r,s)):
            raise ValueError("到達できない勝敗")
    return values


def measure(games,values):
    lengths=[]
    lost=two=two_win=forced=decisions=dropped=converted=0
    for st,frames in games:
        if not frames:
            continue
        hands=[0,0,0,0]
        prev=None
        for idx,result,passed,_ in frames:
            v,r,s,mask,n,save,win,strict=values[idx]
            if mask&(1<<(1+result))==0:
                raise ValueError("実戦の結果が可能な集合にない")
            if prev is not None and (prev[0]<-v or prev[1]!=(mask|prev[1])):
                raise ValueError("次の局面と整合しない")
            prev=v,flip(mask)
            perfect=v==result
            resilient=(r==1 if result==1 else s==-1 if result==-1 else False)
            fixed=mask in (1,2,4)
            if fixed and not perfect:
                raise ValueError("合意された結果が最善で変わった")
            for i,ok in enumerate([True,perfect,resilient,fixed]):
                hands[i]=(hands[i]+1 if ok else 0)
            decisions+=not passed
            forced+=n==1 and not passed
            if not passed and v<0:
                lost+=1
                two+=save>=2
                two_win+=win>=2
                converted+=result>=0
            if not passed and v>=0:
                dropped+=result<0
        lengths.append((st,frames[-1][1],*hands))
    if not lengths:
        return dict(n=0)
    a=np.array(lengths,dtype=int)
    won=a[:,1]!=0
    def dist(x):
        if not len(x):
            return dict(n=0)
        return dict(n=len(x),hist=np.bincount(x).tolist(),median=float(np.median(x)),
                    mean=float(x.mean()),p90=float(np.percentile(x,90)),ge5=int((x>=5).sum()))
    return dict(n=len(games),sample=len(a),observed=dist(a[:,2]),invariant=dist(a[:,5]),
                wins=int(won.sum()),perfect=dist(a[won,3]),resilient=dist(a[won,4]),
                certain=dist(a[won,5]),decisions=decisions,forced=forced,losing=lost,
                two_save=two,two_win=two_win,not_lost_after=converted,lost_after=dropped)


def flip(v):
    return ((v&1)<<2)|(v&2)|((v&4)>>2)


def examine(tag,names,left):
    exe,code=compile_exe(Path(__file__).with_suffix(".cpp"))
    boards={}
    sources={}
    all_games={name:[] for name in names}
    trial={}
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        sources[path.name]=sha(path)
        for name in names:
            if trial.setdefault(name,cfg["rules"][name])!=cfg["rules"][name]:
                raise ValueError("規則の混在")
            key=list(cfg["rules"]).index(name)
            for i in np.where((x[:,0]==key)&(x[:,4]==8))[0]:
                st=int(x[i,1])
                f=turns(trial[name],st,lines[i],int(x[i,3]),left,boards)
                all_games[name].append((st,f))
    print("positions",len(boards),flush=True)
    values=solve(exe,boards)
    reports={}
    for name,games in all_games.items():
        reports[name]=dict(total=measure(games,values),
                           starts=[measure([(g,r) for g,r in games if g==m],values) for m in range(3)])
    # 盤と手番だけに還元した検算用標本。局面を選ぶときに結果の値を使わない。
    sample=[]
    index=list(boards)
    rng=np.random.default_rng(527933)
    for n in range(1,left+1):
        ids=[i for i,(a,b) in enumerate(index) if (a|b).bit_count()==64-n]
        for i in rng.choice(ids,min(8,len(ids)),replace=False):
            a,b=index[i]
            sample.append([format(a,"016x"),format(b,"016x"),*values[i]])
    return dict(tag=tag,source=sources,rules=trial,code=code,left=left,distinct=len(boards),
                reports=reports,sample=sample)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag",nargs="?",default="pure")
    p.add_argument("--names",nargs="+",default=["single","v12","v13","wave"])
    p.add_argument("--left",type=int,choices=range(2,11),default=8)
    p.add_argument("--save",action="store_true")
    o=p.parse_args()
    low_priority()
    data=examine(o.tag,o.names,o.left)
    path=AI/"reports"/"frontier-next"/f"tail-{o.tag}-{o.left}.json"
    if o.save:
        if path.exists() and json.loads(path.read_text(encoding="utf8"))!=data:
            raise ValueError("検算が不一致")
        path.write_text(json.dumps(data,indent=1,allow_nan=False)+"\n",encoding="utf8")
    for name,stat in data["reports"].items():
        v=stat["total"]
        print(name,v["sample"],v["wins"],[(x,round(v[x]["mean"],2),v[x]["ge5"])
            for x in ("perfect","resilient","certain","invariant")],v["losing"],v["two_save"],v["two_win"])


if __name__=="__main__":
    main()
