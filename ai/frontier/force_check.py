"""C++による仕掛けの検出をTSと照合。陽性は全件、陰性は各版各ファイルから指定数。"""
import argparse
import json
import subprocess

import numpy as np

from .arena import read,sha,STORE
from .core import ROOT,rules
from .edition import edition,game_rules
from .evidence import files,store
from .force import K,DIR,fingerprint
from .train import low_priority,check_stop


def validate(tag,mapping,controls,seed):
    rng=np.random.default_rng(seed)
    stats={}
    source=ROOT/"proof/check-force.mjs"
    web=ROOT.parent/"apps/web/src/study/guard.ts"
    variants={k:rules(**game_rules(edition(v) if v else None)) for k,v in mapping.items()}
    sample=0
    for path in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(path)
        rows=[]
        for key,ref in variants.items():
            if not np.array_equal(rules(**cfg["rules"][key]),ref):
                raise ValueError("未対応の候補")
            cache=DIR/tag/key/(path.stem+"-full.npz")
            with np.load(cache,allow_pickle=False) as data:
                if str(data["digest"])!=fingerprint()+sha(path):
                    raise ValueError("検算元が異なる")
                a=data["block"]
            positive=np.flatnonzero(a[:,K["static"]]>0)
            other=np.flatnonzero(a[:,K["static"]]==0)
            selected=rng.choice(other,min(controls,len(other)),replace=False)
            for n in np.sort(np.concatenate((positive,selected))):
                expected={k:int(a[n,i]) for k,i in K.items()}
                j=expected["game"]
                before=lines[j][:expected["decision"]].tolist()
                row=dict(key=key,edition=mapping[key],source=f"{path.name} {j}",start=int(x[j,1]),
                    history=before,expected=expected,checkPrevious=bool(expected["prev"]))
                rows.append(json.dumps(row,separators=(",",":")))
        check_stop()
        if not rows:
            continue
        run=subprocess.run(["node",str(source)],input=("\n".join(rows)+"\n").encode("utf8"),
                           stdout=subprocess.PIPE,timeout=1200,check=True)
        table=json.loads(run.stdout)
        if sum(v["positions"] for v in table.values())!=len(rows):
            raise ValueError("検算漏れ")
        stats[path.name]=table
        sample+=len(rows)
        print(path.name,sample,flush=True)
    if not stats:
        raise ValueError("比較対象なし")
    totals={}
    for key in mapping:
        z=totals[key]={}
        for block in stats.values():
            for item,value in block.get(key,{}).items():
                z[item]=z.get(item,0)+value
    return dict(source=tag,mapping=mapping,controls=controls,seed=seed,scanned=sample,totals=totals,
                counts=stats,files=files(STORE/tag),scanner=fingerprint(),web=sha(web),verifier=sha(source))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("variants",nargs="+")
    p.add_argument("--controls",type=int,default=30)
    p.add_argument("--seed",type=int,default=889143)
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    low_priority()
    mapping={v.partition("=")[0]:v.partition("=")[2] or None for v in o.variants}
    result=validate(o.tag,mapping,o.controls,o.seed)
    print(result["totals"])
    if o.report:
        store("checked-forces-"+o.tag,result)


if __name__=="__main__":
    main()
