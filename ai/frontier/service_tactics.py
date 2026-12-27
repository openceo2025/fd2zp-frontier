"""独立確認後に、宣言の機会、短い読み、実際の詰みを別々に採点。CPU専用。"""
import argparse
import ctypes as ct
from functools import lru_cache
import hashlib
from pathlib import Path
import numpy as np

from . import service_plan as plan
from .service_results import FINALS, verified, mean
from . import access, force, insight, scorecard
from .arena import read
from .core import REPLY, ptr, rules,lib
from .train import check_stop,low_priority

FIELDS="idx ply side choices open exposed can actual_exposed switched mate actual_mate".split()
K={k:i for i,k in enumerate(FIELDS)}
SRC=plan.ROOT/"proof/service_escape.cpp"


@lru_cache(maxsize=1)
def library():
    if not REPLY:
        raise ValueError("FRONTIER_REPLY=1 が必要です")
    digest=hashlib.sha256(SRC.read_bytes()+force.HEADER.read_bytes()).hexdigest()
    dll=force.proof_library("service_escape",digest)
    if dll.escape_width()!=len(K):
        raise ValueError("列の検査")
    dll.service_escape.argtypes=[ct.c_void_p,ct.c_void_p,ct.c_int,ct.c_void_p,ct.c_int]
    dll.service_escape.restype=ct.c_int
    return dll


def inspect(rule,line):
    line=np.ascontiguousarray(line,np.uint16)
    if line.ndim!=1 or not 0<len(line)<=810 or rule.shape!=(24,) or rule.dtype!=np.float32 or not rule.flags.c_contiguous:
        raise ValueError("棋譜形式")
    out=np.zeros((32,len(FIELDS)),np.int32)
    n=library().service_escape(ptr(rule),ptr(line),len(line),ptr(out),out.size)
    if n<0:raise ValueError(("王手の調査",n))
    a=out[:n].copy()
    if (np.any(a[:,K["open"]]>a[:,K["choices"]]) or np.any(a[:,K["exposed"]]>a[:,K["open"]])
        or np.any(a[:,K["switched"]]>a[:,K["can"]]) or a[:,K["switched"]].sum()>1):
        raise ValueError("王手の応答分類")
    return a


def escapes(tag):
    # 出口を開いたために棋譜そのものが変わる。旧案は特例があった場合の最初の分岐候補を数える。
    result={}
    for path in sorted((plan.GAMES/tag).glob("*.npz")):
        check_stop()
        cfg,x,lines=read(path)
        opts=list(cfg["rules"])
        params=[rules(**v) for v in cfg["rules"].values()]
        for i in np.flatnonzero((x[:,1]==2)&(x[:,7]>1)):
            row=x[i]
            key=opts[int(row[0])]
            z=result.setdefault(key,dict(reached=0,offered=0,available_after_move=0,used=0,won=0,
                         losses=0,draws=0,cut=0,eligible_plies=0,not_switched_at_threat=0,all_mated=0,played_mated=0,
                         mated_in_game=0,avoided=0,saved_wins=0,saved_draws=0,saved_losses=0,saved_cuts=0,examples=[]))
            z["reached"]+=1
            line=lines[i]
            a=inspect(params[int(row[0])],line)
            if not len(a):continue
            get=lambda k:a[:,K[k]]
            z["offered"]+=1
            z["eligible_plies"]+=len(a)
            z["available_after_move"]+=int(get("can").any())
            # 同じ盤で合法なすべての王手回避が相手の次の手で詰むときだけ。
            forced=get("choices")==get("exposed")
            chosen=get("switched")!=0
            exposed=get("actual_exposed")>0
            z["all_mated"]+=int(forced.any())
            z["played_mated"]+=int(exposed.any())
            z["mated_in_game"]+=int((forced&(get("actual_mate")>0)).any())
            z["not_switched_at_threat"]+=int(forced.any() and not (forced&chosen).any())
            if not chosen.any():continue
            j=int(np.flatnonzero(chosen)[0])
            if row[31]!=get("side")[j] or row[5]!=1:
                raise ValueError("切り返した本人と種目")
            z["used"]+=1
            v=int(row[3]*row[31])
            end="cut" if row[4]==9 else "won" if v==1 else "losses" if v==-1 else "draws"
            z[end]+=1
            if not forced[j]:continue
            z["avoided"]+=1
            z[dict(won="saved_wins",draws="saved_draws",losses="saved_losses",cut="saved_cuts")[end]]+=1
            if len(z["examples"])<6 and end=="won":
                k=int(get("idx")[j])
                z["examples"].append(dict(file=path.name,row=int(i),ply=int(get("ply")[j]),
                    replies=int(get("choices")[j]),actual=int(line[k]),mate=int(get("mate")[j]),
                    remaining=int(row[11]),total=int(row[8])))
    for z in result.values():
        if (z["used"]!=sum(z[u] for u in ("won","draws","losses","cut")) or
            z["all_mated"]!=z["not_switched_at_threat"]+z["avoided"]):
            raise ValueError("集計の不一致")
    return result


def discovery(e):
    """早い時点の誤検出を残し、発見時点は初回のみ。全て変更する本人からの評価。"""
    f=insight.E
    def one(a):
        now=a[:,f["now0"]:f["now5"]+1].astype(float)
        wait=a[:,f["hold0"]:f["hold5"]+1].astype(float)
        gap=now-wait
        hidden=gap[:,0]<.05
        early=(gap[:,1]>=.10)
        middle=(gap[:,2]>=.10)
        stable=hidden&(gap[:,3]>=.10)
        counts=[int((stable&u).sum()) for u in (early,~early&middle,~early&~middle)]
        if sum(counts)!=int(stable.sum()):raise ValueError("初見の分類")
        at_risk=a[:,f["positional"]]<=.35
        leading=a[:,f["positional"]]>=.65
        escape=at_risk&(gap[:,3]>=.1)&(now[:,3]>=.35)
        squeeze=leading&(a[:,f["drop_good"]]>=2)&(a[:,f["hold_good"]]<=1)
        return dict(n=len(a),initial_low=int(hidden.sum()),emerged_2_3_5=counts,
            vanished=int((hidden&(early|middle)&(gap[:,3]<.05)).sum()),
            viable_inside=int(((now[:,3]>=.2)&(wait[:,3]>=.2)).sum()),
            use_advantage=mean(gap[:,3]),option_advantage=mean(wait[:,3]-a[:,f["drop5"]]),
            both_near=int((abs(gap[:,3])<=.10).sum()),
            behind=int(at_risk.sum()),saved=int(escape.sum()),ahead=int(leading.sum()),squeeze=int(squeeze.sum()))
    def cells(a):
        period=np.digitize(a[:,f["local"]],[16,31])
        return dict(all=one(a),by_phase_period=[[one(a[(a[:,f["phase"]]==ph)&(period==b)])
                            for b in range(3)] for ph in (1,2)])
    sample=e[:,f["sample"]]>0
    played=e[:,f["actual"]]>0
    return dict(sample=cells(e[sample]),sample_stay=cells(e[sample&~played]),
                sample_switched=cells(e[sample&played]),all_switched=cells(e[played]))


def assess(tag,key,threads):
    # 各局・各段階での任意の一機会と実際の全宣言。打切り局は除外。
    xs=[];ys=[];es=[];records=[];count=0
    for path,cfg,x,lines,y,e in insight.data(tag,2,threads):
        check_stop()
        if list(cfg["rules"])!=[key]:raise ValueError("案の混入")
        cache=insight.DEST/tag/(path.stem+f"-v{insight.VERSION}-w2.npz")
        with np.load(cache,allow_pickle=False) as source:
            if str(source["dll"])!=Path(lib._name).name or list(source["event"])!=insight.EVENT:
                raise ValueError("読み手の版が一致しません")
        e[:,insight.E["game"]]+=count
        es.append(e); xs.append(x); ys.append(y);records.extend(lines)
        count+=len(x)
    x,y,e=map(np.vstack,(xs,ys,es))
    use=x[:,4]!=9
    good=e[use[e[:,insight.E["game"]].astype(int)]]
    card=scorecard.card(x,y,e,records)
    selected=("distinct","max_repetitions","tails","last","after_change","fixed","ending_by_mode",
              "games_behind","options_in_game","abrupt","early","per_game")
    return dict(played=int(use.sum()),summary={k:card[k] for k in selected},discovery=discovery(good))


def run(name,threads,long):
    info,_=verified(name)
    tag=plan.BY_NAME[name].tag
    result=escapes(tag)
    for k,row in result.items():
        old=info["choices"][k]["access"]
        for field,other in [("reached","games"),("used","check_used"),("won","check_won")]:
            if row[field]!=old[other]:raise ValueError((k,field,other,row[field],old[other]))
        if k.endswith("-check") and row["offered"]!=old["check_only"]:
            raise ValueError("王手の特例件数")
    raw=plan.REPORT/(name+".json")
    doc=dict(stage=name,source=plan.sha(raw),escape_source=plan.sha(SRC),escapes=result)
    plan.write(plan.REPORT/("escapes-"+name+".json"),doc)
    print(name,"escape replay",sum(t["reached"] for t in result.values()),flush=True)
    if not long:return
    if name not in FINALS:raise ValueError("一案の確認戦のみ")
    key,=info["rules"]
    a=access.collect(tag,threads)[key]
    f=force.process(tag,key,threads,False)
    # full=Falseは直前の手番にさかのぼる反実仮想を省く。未計測の守備欄を書き出さない。
    for v in f["results"].values():v.pop("defense",None)
    summary=dict(stage=name,source=doc["source"],candidate=key,access=a,mate=f,observer=assess(tag,key,threads))
    plan.write(plan.REPORT/("decisions-"+name+".json"),summary)
    print(name,"decision report",flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("stages",nargs="+",choices=("historical","scan3","scan16","semi48",*FINALS))
    p.add_argument("--decisions",action="store_true")
    p.add_argument("--threads",type=int,choices=(1,2,3,4),default=2)
    args=p.parse_args()
    low_priority()
    for stage in args.stages:
        if stage=="historical":
            source=plan.REPORT/"prior-48000.json"
            old=plan.read(source)
            for tag in ("trial3","trial64","trial256"):
                if {p.name:plan.sha(p) for p in (plan.GAMES/tag).glob("*.npz")}!=old[tag]["blocks"]:
                    raise ValueError("前回の検査の棋譜 "+tag)
            data={s:escapes(s)["reply15f4"] for s in ("trial3","trial64","trial256")}
            plan.write(plan.REPORT/"prior-escapes.json",dict(source=plan.sha(SRC),games=plan.sha(source),cases=data))
            print("historical",[(k,v["all_mated"]) for k,v in data.items()])
        else:
            run(stage,args.threads,args.decisions)
