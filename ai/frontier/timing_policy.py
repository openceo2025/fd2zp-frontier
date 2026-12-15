"""終局を伏せた状態で、切り札を切るときを二つの質問で選べるか。"""
import argparse
from collections import Counter
import numpy as np
from .arena import STORE, read, sha
from .balance import clustered_moments
from .branches import BASE
from .core import State, KEEP, TO, rules
from .evidence import files, store
from .insight import E
from .joker import load


def partitions(ids, positions, k=5, seed=210707):
    """同じ対局か同じ盤を連結。大きい成分を先に、同数なら固定乱数で割当。"""
    if len(ids)!=len(positions) or k<2:
        raise ValueError("分割条件")
    parent=list(range(len(ids)))
    def root(j):
        while j!=parent[j]:
            parent[j]=parent[parent[j]]
            j=parent[j]
        return j
    for col in (ids,positions):
        last={}
        for i,v in enumerate(col):
            parent[root(i)]=root(last.setdefault(v,i))
    groups=np.array([root(i) for i in range(len(ids))])
    keys,n=np.unique(groups,return_counts=True)
    if len(keys)<k:
        raise ValueError("独立な群が少なすぎます")
    rng=np.random.default_rng(seed)
    sizes=np.zeros(k,dtype=int)
    lookup={}
    for i in np.lexsort((rng.random(len(keys)),-n)):
        f=int(np.argmin(sizes))
        sizes[f]+=n[i]
        lookup[keys[i]]=f
    return groups,np.array([lookup[g] for g in groups])


def question(v,a,b):
    """二本の棋譜の分岐直前だけを再生する。後続の応手は使わない。"""
    n=int(v[E["token"]])
    if len(a)<=n or len(b)<=n or not np.array_equal(a[:n],b[:n]) or b[n]!=KEEP or a[n]!=TO+int(v[E["target"]]):
        raise ValueError("宣言と温存の対応")
    return a[:n],int(a[n])


def cards(spec,e,lines):
    rule=rules(**spec)
    features=[]
    positions=[]
    for i,v in enumerate(e):
        if v[E["sample"]]!=1:
            raise ValueError("実戦の宣言だけに絞った標本は不可")
        prefix,target=question(v,lines[i*3],lines[i*3+1])
        s=State(int(v[E["start"]]),rule)
        for a in prefix:
            s.apply(a)
        info=s.info()
        if (target not in s.moves() or KEEP not in s.moves()
                or any(info[k]!=v[E[f]] for k,f in (("turn","side"),("mode","mode"),("phase","phase"),
                                                    ("ply","ply"),("phasePly","local")))):
            raise ValueError("宣言前の局面を再現できません")
        board=s.board()
        side=info["turn"]
        positions.append((info["phase"],info["mode"],side,board))
        who=board.swapcase() if side else board
        ours=sum(c.isupper() for c in who)
        theirs=sum(c.islower() for c in who)
        value=sum(w*(who.count(c)-who.count(c.lower())) for w,c in zip((9,5,3,3,1),"QRBNP"))
        corners="".join(who[j] for j in (0,7,56,63))
        keep=s.copy()
        keep.apply(KEEP)
        s.apply(target)
        features.append(dict(chess=info["mode"]==0,go=info["mode"]==1,reversi=info["mode"]==2,
                 phase=info["phase"],local=info["phasePly"],white=not side,first=side==info["first"],
                 empty=who.count("."),own=ours,opponent=theirs,edge=ours-theirs,pieces=value,
                 kings=who.count("K"),enemy_kings=who.count("k"),corners=sum(c.isupper() for c in corners),
                 their_corners=sum(c.islower() for c in corners),reply_now=len(s.moves()),reply_hold=len(keep.moves())))
    return {k:np.array([row[k] for row in features],dtype=float) for k in features[0]},positions


def queries(d,e):
    """あらかじめ決めたしきい値。分岐後の成績と宣言の有無を質問に含めない。"""
    thresholds=dict(phase=[1],local=[5,10,15,20,25,30,35,40,50],empty=[4,8,16,24,32,40,48],
                    own=[5,10,12,15,20,25,30],opponent=[5,10,12,15,20,25,30],
                    edge=[-10,-5,-3,-1,0,2,4,9],pieces=[-10,-5,-3,-1,0,2,4,9],
                    kings=[0,1],enemy_kings=[0,1],corners=[0,1,2],their_corners=[0,1,2],
                    reply_now=[1,2,3,5,8,12,20,30,40],reply_hold=[1,2,3,5,8,12,20,30,40])
    visible={f"{name}<={cut}":v<=cut for name,v in d.items() for cut in thresholds.get(name,[0])}
    yield "visible",visible
    for h in (0,2,3,5):
        q=visible.copy()
        a,b=(e[:,E[p+str(h)]] for p in ("now","hold"))
        for name,v in (("after",a),("before",b)):
            for cut in (.1,.25,.35,.5,.65,.75,.9):
                q[f"{name}<={cut}"]=v<=cut
        for cut in (-.5,-.25,-.1,0,.1,.25,.5):
            q[f"gap<={cut}"]=a-b<=cut
        yield str(h),q


def tree(features,adv,train,minimum=30,depth=2):
    """訓練内で子の期待得点の合計が親を上回った時だけ分ける。"""
    total=adv[train].sum()
    best=max(total,0.)
    key=None
    if depth>0 and train.sum()>=2*minimum:
        for name,query in features.items():
            left=train&query
            if left.sum()<minimum or (train&~query).sum()<minimum:
                continue
            u=adv[left].sum()
            value=max(u,0.)+max(total-u,0.)
            if value>best:
                key,best=name,value
    if key is None:
        return bool(total>0)
    a=features[key]
    return [key,tree(features,adv,train&a,minimum,depth-1),
            tree(features,adv,train&~a,minimum,depth-1)]


def apply(rule,features,n):
    if isinstance(rule,bool):
        return np.full(n,rule)
    name,left,right=rule
    return np.where(features[name],apply(left,features,n),apply(right,features,n))


def predict(e,d,adv,folds):
    modes=(e[:,E["mode"]]*2+e[:,E["phase"]]).astype(int)
    result={k:np.zeros(len(e),bool) for k in ("constant","per_mode","visible","0","2","3","5")}
    trees=[]
    for f in np.unique(folds):
        test=folds==f
        train=~test
        result["constant"][test]=adv[train].sum()>0
        for m in np.unique(modes):
            q=modes==m
            result["per_mode"][q&test]=adv[train&q].sum()>0 if (q&train).any() else adv[train].sum()>0
        ruleset={}
        for key,features in queries(d,e):
            ruleset[key]=rule=tree(features,adv,train)
            result[key][test]=apply(rule,features,len(e))[test]
        trees.append(ruleset)
    return result,trees


def measure(e,x,decisions,groups,folds):
    a,b=x[:,:2].T
    p=dict(now=np.ones(len(a),bool),hold=np.zeros(len(a),bool),
           recorded=e[:,E["actual"]]>0,oracle=a>b,**decisions)
    points={k:np.where(v,a,b) for k,v in p.items()}
    def contrast(y):
        return dict(**clustered_moments(y,groups),
                    by_fold=[float(y[folds==f].mean()) for f in np.unique(folds)])
    result={}
    for k,y in points.items():
        result[k]=dict(rate=float(p[k].mean()),score=clustered_moments(y,groups),
                       vs_mode=contrast(y-points["per_mode"]),
                       vs_recorded=contrast(y-points["recorded"]))
    result["deep_minus_static"]=contrast(points["5"]-points["0"])
    result["horizons"]={f"{a}-{b}":contrast(points[a]-points[b])
                        for a,b in (("2","0"),("3","0"),("3","2"),("5","2"),("5","3"))}
    result["by_phase"]=[]
    for phase in (1,2):
        for mode in range(3):
            s=(e[:,E["mode"]]==mode)&(e[:,E["phase"]]==phase)
            if s.any():
                result["by_phase"].append(dict(phase=phase,mode=mode,n=int(s.sum()),
                    scores={k:float(v[s].mean()) for k,v in points.items()},
                    triggered=float(p["recorded"][s].mean()),
                    drop=float(x[s,2].mean()),effect=clustered_moments((a-b)[s],groups[s])))
    return result


def analyze(tags):
    meta,e,x,done,ids=load(tags[0])
    all_scores={tags[0]:x}
    env={tags[0]:meta}
    for tag in tags[1:]:
        m,ev,y,keep,g=load(tag)
        if (m["manifest"]!=meta["manifest"] or m["variant"]!=meta["variant"] or
                not np.array_equal(ev,e) or not np.array_equal(g,ids)):
            raise ValueError("局面または並び順が一致しません")
        if tag in env or any(all(m[k]==old[k] for k in ("checkpoints","teachers","sims","seed"))
                             for old in env.values()):
            raise ValueError("読み手の重複")
        env[tag]=m
        all_scores[tag]=y
        done&=keep
    root=STORE/meta["source"]/meta["manifest"][0]["file"]
    if sha(root)!=meta["manifest"][0]["sha256"]:
        raise ValueError("設定の元データが不一致")
    rule=read(root)[0]["rules"][meta["variant"]]
    lines=[]
    for path in sorted((BASE/tags[0]).glob("*.npz")):
        lines.extend(read(path)[2])
    if len(lines)!=3*len(e):
        raise ValueError("分岐の棋譜が不足しています")
    d,pos=cards(rule,e,lines)
    e=e[done]
    ids=ids[done]
    d={name:values[done] for name,values in d.items()}
    pos=[v for v,ok in zip(pos,done) if ok]
    groups,folds=partitions(ids,pos)
    result=dict(sources={tag:files(BASE/tag) for tag in tags},config=env,rule=rule,
                n=len(e),excluded=int((~done).sum()),games=len(np.unique(ids)),
                positions=len(set(pos)),clusters=len(np.unique(groups)),
                largest_cluster=max(Counter(groups).values()),folds=np.bincount(folds).tolist(),models={})
    for tag,x in all_scores.items():
        adv=(x[:,0]-x[:,1])[done]
        pred,trees=predict(e,d,adv,folds)
        result["models"][tag]=dict(trees=trees,eval={
            label:measure(e,y[done],pred,groups,folds) for label,y in all_scores.items()})
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs="+")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    r=analyze(o.tags)
    print(r["n"],r["games"],r["positions"],r["clusters"],r["largest_cluster"],r["folds"])
    for trained,model in r["models"].items():
        for tag,rows in model["eval"].items():
            print(trained,"=>",tag,{k:round(100*v["score"]["value"],2) for k,v in rows.items() if "score" in v})
    if o.report:
        extra={k:{j:rec.pop("horizons") for j,rec in m["eval"].items()} for k,m in r["models"].items()}
        store("timing-"+"-".join(o.tags),r)
        store("horizons-"+"-".join(o.tags),dict(sources=r["sources"],models=extra))


if __name__=="__main__":
    main()
