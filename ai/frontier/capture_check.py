"""手生成の独立したWeb版で、チェスから囲碁へ移る3手の最大保証数を照合。"""
import argparse
import hashlib
import json
import subprocess
import numpy as np
from .capture import K,ROOT,batches,fingerprint
from .edition import edition,game_rules
from .core import rules
from .arena import STORE,sha
from .evidence import files,store
from .train import low_priority,check_stop


def candidates(tag,key,version,rng):
    spec=rules(**game_rules(edition(version) if version else None))
    tasks=[]
    for path,rule,x,lines,_,d in batches(tag,key,2):
        if not np.array_equal(rules(**rule),spec):
            raise ValueError("Web版にその対局条件がありません")
        ids=list(np.flatnonzero(d[:,K["best"]]>=2))
        for k in (0,1):
            pick=np.flatnonzero(d[:,K["best"]]==k)
            ids.extend(rng.choice(pick,min(len(pick),5),replace=False))
        for i in ids:
            a={k:int(d[i,j]) for k,j in K.items()}
            j=a["game"]
            prefix=lines[j][:a["token"]]
            tasks.append(dict(key=key,edition=version,start=int(x[j,1]),source=f"{path.stem}:{j}",
               prefix=prefix.tolist(),history=hashlib.sha256(prefix.astype("<u2").tobytes()).hexdigest()[:20],
               expected=a,recorded=int(lines[j][a["token"]])))
    return sorted(tasks,key=lambda t:-t["expected"]["best"])


def inspect(tag,versions,seed=651588,examples=False):
    rng=np.random.default_rng(seed)
    src=ROOT/"proof/check-capture.mjs"
    result=dict(versions=versions,tag=tag,seed=seed,sources=files(STORE/tag),
                model=fingerprint(),verifier=sha(src),groups={})
    selected=[]
    for key,version in versions.items():
        check_stop()
        tasks=candidates(tag,key,version,rng)
        subprocess_input="\n".join(json.dumps(t,separators=(",",":")) for t in tasks)+"\n"
        checked=subprocess.run(["node",str(src)],input=subprocess_input.encode("utf8"),
            stdout=subprocess.PIPE,check=True,timeout=3600)
        data=json.loads(checked.stdout)
        if len(tasks)!=len(data["checked"]):
            raise ValueError("照合していない局面があります")
        result["groups"][key]=data["counts"]
        print(key,data["counts"],flush=True)
        sample=[]
        games=set()
        seen=set()
        for row,t in zip(data["checked"],tasks,strict=True):
            if row["history"]!=t["history"]:
                raise ValueError("局面不一致")
            v=t["expected"]
            if (v["moves"]<2 or v["best"]<2 or v["ties"]>3 or v["active"]<1 or
                (version is None and v["phase"]!=2) or (v["ties"]>=v["legal"])
                or row["board"] in seen or t["source"] in games):
                continue
            games.add(t["source"])
            seen.add(row["board"])
            sample.append(dict(edition=version,start=t["start"],prefix=t["prefix"],history=t["history"],
                source=t["source"],side=v["who"],ply=v["ply"],target=v["best"],answers=row["answers"]))
        print("available",key,len(sample),flush=True)
        if examples:
            if len(sample)<12:
                raise ValueError("出題可能な問題の不足")
            selected.extend(sample[:12])
    if examples:
        order=sorted(selected,key=lambda v:(v["target"],len(v["answers"]),v["history"]))
        result["examples"]=order
        for i,r in enumerate(order):
            print(i+1,r["edition"],r["side"],r["target"],r["answers"],flush=True)
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    p.add_argument("--examples",action="store_true")
    o=p.parse_args()
    low_priority()
    result=inspect("pure",{"v13":None,"wave":"frontier-b1"},examples=o.examples)
    if o.report:
        store("verified-capture-pure",result)


if __name__=="__main__":
    main()
