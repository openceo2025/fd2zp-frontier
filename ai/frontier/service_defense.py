"""リバーシ開始の初回の3手詰め機会と、1手前に攻めを防ぐ選択肢。選抜外。"""
import argparse
from collections import defaultdict
import hashlib
import json
import subprocess

import numpy as np

from . import force
from . import service_plan as plan
from .service_results import verified, FINALS
from .core import REPLY
from .train import low_priority

K=force.K


def first_threats(block):
    a=block[(block[:,K["phase"]]==1)&(block[:,K["force"]]>0)]
    if not len(a):return a
    order=np.lexsort((a[:,K["ply"]],a[:,K["game"]]))
    a=a[order]
    ids=a[:,K["game"]]
    return a[np.r_[True,ids[1:]!=ids[:-1]]]


def counts(a):
    def col(k):return a[:,K[k]]
    def total(mask):return int(mask.sum())
    previous=col("prev")>0
    safe=col("escape")>0
    leave=col("preempt")>0
    if (safe&~previous).any() or (col("escape")>col("options")).any():
        raise ValueError("直前の手の内訳")
    hit=col("hit")>0
    lost=(col("winner")*np.where(col("who")==1,1,-1))<0
    result=dict(n=len(a),before_or_on_16=total(col("ply")<=16),
                one_action=total(col("force")==1),one_place=total(col("squares")==1),
                chosen=total(hit),chosen_lost=total(hit&lost),
                missed_lost=total(~hit&lost),no_previous=total(~previous),
                can_stay=total(previous&safe),
                unique_stay_location=total(previous&safe&(col("escape_squares")==1)),
                can_only_switch=total(previous&~safe&leave),
                no_defense=total(previous&~safe&~leave))
    if sum(result[k] for k in ("can_stay","can_only_switch","no_defense","no_previous"))!=len(a):
        raise ValueError("全数")
    return result


def crosscheck(name,stage,key,meta):
    """直前の応手の種類ごとに最大10局、別実装で全着手・全変更を再検算。"""
    from .edition import edition,game_rules
    version="frontier-study-15-six"
    if game_rules(edition(version))!=meta["rules"][key]:
        raise ValueError("Web版の対象が違います")
    pools=defaultdict(list)
    for file,_ in stage.blocks():
        path=force.DIR/stage.tag/key/(file[:-4]+"-full.npz")
        with np.load(path,allow_pickle=False) as f:
            a=first_threats(f["block"])
        for row in a:
            if not row[K["prev"]]:continue
            category=("one" if row[K["escape_squares"]]==1 else "many" if row[K["escape"]]
                      else "switch" if row[K["preempt"]] else "none")
            label=f'{file}:{row[K["game"]]}'
            pools[category].append((hashlib.sha256(label.encode()).digest(),file,row))
    cases=[]
    picked={}
    for category in sorted(pools):
        for _,file,row in sorted(pools[category],key=lambda entry:entry[0])[:10]:
            gid=int(row[K["game"]])
            label=f"{file}:{gid}"
            with np.load(plan.GAMES/stage.tag/file,allow_pickle=False) as f:
                base=int(f["offsets"][gid])
                history=f["moves"][base:base+row[K["decision"]]].tolist()
            expected={col:int(row[K[col]]) for col in
                      ("legal","force","squares","prev","options","escape","preempt","escape_squares")}
            cases.append(dict(key=category,edition=version,source=label,start=2,history=history,
                              expected=expected,checkPrevious=True))
            picked.setdefault(category,[]).append(label)
    script=plan.ROOT/"proof"/"check-force.mjs"
    response=subprocess.run(["node",str(script)],cwd=plan.ROOT,
        input="".join(json.dumps(item)+"\n" for item in cases),capture_output=True,
        encoding="utf8",timeout=300)
    if response.returncode:raise ValueError(response.stderr)
    result=json.loads(response.stdout)
    if not cases or {k:v["defense"] for k,v in result.items()}!={k:len(a) for k,a in picked.items()}:
        raise ValueError("検算数")
    source=plan.REPORT/("defense-"+name+".json")
    plan.write(plan.REPORT/("recheck-"+name+".json"),dict(source=plan.sha(source),
                 checker=plan.sha(script),cases=picked,result=result),freeze=True)
    print("TS/C++",len(cases),sum(v["defenseMoves"] for v in result.values()))


def main(name,threads):
    if not REPLY:raise ValueError("FRONTIER_REPLY=1")
    meta,_=verified(name)
    source=plan.REPORT/("decisions-"+name+".json")
    base=plan.read(source)
    if base["source"]!=plan.sha(plan.REPORT/(name+".json")):raise ValueError("簡易検査の元データ")
    key,=meta["rules"]
    stage=plan.BY_NAME[name]
    out=force.process(stage.tag,key,threads,True)
    for mode,v in out["results"].items():
        if {k:x for k,x in v.items() if k!="defense"}!=base["mate"]["results"][mode]:
            raise ValueError("3手詰めの再現")
    records=[]
    candidates=[]
    for file,_ in stage.blocks():
        path=force.DIR/stage.tag/key/(file[:-4]+"-full.npz")
        with np.load(path,allow_pickle=False) as data:
            if str(data["digest"])!=force.fingerprint()+meta["blocks"][file]["sha256"]:
                raise ValueError("棋譜と検査の照合")
            a=first_threats(data["block"])
        records.append(a)
        # 1局面の紹介用。選抜・主判定には使わない。16手のばらつきの期間を外す。
        for row in a:
            v=lambda k:int(row[K[k]])
            if (v("ply")<=16 or v("force")!=1 or v("hit") or
                    v("winner")*(1 if v("who")==1 else -1)>=0):
                continue
            candidates.append(dict(file=file,row=v("game"),index=v("decision"),ply=v("ply"),
                 action=v("chosen"),answers=v("answers"),check=bool(v("checked")),legal=v("legal"),
                 escapes=v("escape"),preempts=v("preempt"),places=v("escape_squares")))
    a=np.vstack(records)
    all_games=counts(a)
    if all_games["n"]!=base["mate"]["results"]["start"]["forced"]["games"]:
        raise ValueError("初出の数")
    dest=plan.REPORT/("defense-"+name+".json")
    report=dict(source=plan.sha(source),checker=force.fingerprint(),candidate=key,first_threat=all_games,
        by_attacker=[counts(a[a[:,K["who"]]==c]) for c in (1,0)],
        all_positions=out["results"]["start"]["defense"],example_pool=len(candidates),
        examples=sorted(candidates,key=lambda x:(x["answers"],x["ply"],x["file"],x["row"]))[:24])
    plan.write(dest,report,freeze=True)
    print(dest.name,all_games,len(candidates))
    crosscheck(name,stage,key,meta)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("stages",choices=FINALS,nargs="+")
    cli.add_argument("--threads",type=int,default=2,choices=(1,2))
    args=cli.parse_args()
    low_priority()
    for name in args.stages:
        main(name,args.threads)
