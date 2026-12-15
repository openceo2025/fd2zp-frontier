"""王を選ぶ学習の設計と、保存した局面に選択の手本が含まれるかの検査。"""
import argparse
from collections import Counter
import json
from pathlib import Path
from struct import Struct

from .arena import sha
from .core import ROOT,TWIN,lib,rules
from .cup import MODELS
from .evidence import store
from .route_plan import routes
from .train import low_priority,check_stop
from .twin_build import export,plan as twins

STUDENTS=("lab/royal-a/s032","lab/royal-b/s032")
SEEDS=(812449,921527)
CYCLES=32
EVALS=2_000_000
RULES=ROOT/"data/arena/royal.json"


def curriculum():
    """王を選ぶ稽古用の重複は意図的。評価には含めない。"""
    _,jobs=routes()
    pop={}
    seen=set()
    for code,(_,spec) in jobs.items():
        key=rules(**spec).tobytes()
        if key in seen:continue
        seen.add(key)
        pop["route-"+code]=spec
    for k,v in twins().items():
        for repeat in range(3 if v.get("quiet_king") else 1):
            pop[f"twin-{k}-{repeat}"]=v
    return pop


# engine/api.cpp saveReplay。ヘッダ内の global features 2,3,5,59 は
# リバーシ、宣言時、2種目目、王を選べる版。policyの番号はtwin_build参照。
HEAD=Struct("<216xff4xf212xf39xI")
ITEM=Struct("<I")
SWITCH=79*64+1


def samples(path):
    block=path.read_bytes()
    i=0
    count=Counter()
    while i<len(block):
        r,stage,phase,second,n=HEAD.unpack_from(block,i)
        i+=HEAD.size
        if not 0<=n<=512 or i+4*n>len(block):
            raise ValueError((path,i,n,len(block)))
        count["all"]+=1
        if r==stage==phase==1 and second==2:
            pol={}
            for j in range(n):
                y=ITEM.unpack_from(block,i+4*j)[0]
                pol[y>>16]=y&65535
            if tuple(sorted(pol)) not in [(SWITCH,SWITCH+1),(SWITCH,SWITCH+1,SWITCH+3)] or len(pol)!=n:
                raise ValueError((path,i,pol))
            if abs(sum(pol.values())-65535)>2:raise ValueError("教師方策の総和")
            count["declaring"]+=1
            if SWITCH+3 in pol:
                count["options"]+=1
                x=pol[SWITCH+3]
                count["positive"]+=int(x>0)
                count["preferred"]+=int(x>max(pol[SWITCH],pol[SWITCH+1]))
                count["mass"]+=x
        i+=4*n
    if i!=len(block):raise ValueError("局面ファイルが途切れています")
    return count


def prepare():
    if not TWIN or HEAD.size!=491:raise ValueError("王の選択に対応した形式が必要")
    plan=curriculum()
    export("royal",plan)
    print(len(plan),"options",sum(bool(v.get("quiet_king")) for v in plan.values()))
    return plan


def audit(report):
    import torch
    torch.set_num_threads(1)
    plan=prepare()
    result={}
    for parent,child,seed in zip(MODELS,STUDENTS,SEEDS,strict=True):
        folder=(ROOT/"models"/child).parent
        file=folder/"experiment.json"
        m=json.loads(file.read_text(encoding="utf8"))
        if (m["source"]!=parent or m["parent"]!=sha(ROOT/"models"/(parent+".pt")) or
            list(m["rules"].items())!=list(plan.items()) or m["features"]!="cycle-2" or
            (m["seed"],m["sims"],m["cycles"],m["evals"],m["keep_every"])!=(seed,24,CYCLES,EVALS,8)):
            raise ValueError("学習条件")
        log=folder/"cycles.jsonl"
        rows=[json.loads(s)for s in log.read_text(encoding="utf8").splitlines()]
        if [v["cycle"]for v in rows]!=list(range(1,CYCLES+1)):raise ValueError("学習サイクルの欠落")
        if {v["dll"] for v in rows}!={Path(lib._name).name}:raise ValueError("エンジンの相違")
        info=dict(parent=parent,seed=seed,manifest=sha(file),parent_hash=m["parent"],log=sha(log),
                  peak_mb=max(v["peakMB"]for v in rows),weights={},replays={})
        result[child]=info
        total=Counter()
        for i,v in enumerate(rows,1):
            check_stop()
            replay=folder/f"replay-{i:03d}.bin"
            values=samples(replay)
            total+=values
            if total["all"]!=v["samples"]:raise ValueError("実際の学習局面数")
            info["replays"][replay.name]=dict(sha=sha(replay),counts=dict(values))
            if i%8:continue
            p=folder/f"s{i:03d}.pt"
            data=torch.load(p,map_location="cpu",weights_only=True)
            rec=data["progress"]
            stats={k:rec[k] for k in ("cycle","samples","steps","games","teacher","evals")}
            if data["experiment"]!=info["manifest"] or any(v[k]!=value for k,value in stats.items()):
                raise ValueError("重み条件の不一致")
            if any(not torch.isfinite(w).all() for w in data["net"].values()):raise ValueError("学習の発散")
            for item in rec["shards"]:
                stamp=info["replays"][item["file"]]
                if stamp["sha"]!=item["sha"] or stamp["counts"]["all"]!=item["n"]:
                    raise ValueError("学習局面の履歴")
            info["weights"][p.stem]=dict(shape=data["cfg"],stats=stats,model=sha(p))
        if not total["positive"]:raise ValueError("王の選択の手本が無い")
        info["distribution"]={**total,"alternative_probability":total["mass"]/65535/total["options"]}
        print(child,info["weights"]["s032"]["stats"],info["distribution"],flush=True)
    if report:store("royal-training",dict(schedule=sha(RULES),training=result))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--audit",action="store_true")
    p.add_argument("--report",action="store_true")
    opt=p.parse_args()
    low_priority()
    if opt.audit or opt.report:audit(opt.report)
    else:prepare()
