"""研究用C++で終局まで指した対局を配信側TypeScriptで一手ずつ独立採点する。
python -m frontier.replay pure v13 wave=frontier-b1 --report
"""
import argparse
import json
import re
import subprocess

import numpy as np
from .arena import ROOT,STORE,read,sha
from .core import rules
from .edition import edition,game_rules
from .evidence import store
from .measure import C
from .train import low_priority,check_stop

HERE=ROOT/"proof"/"replay.mjs"


def inspect(tag,selected):
    blocks={}
    totals={}
    versions={k:edition(v) if v else None for k,v in selected.items()}
    counts={k:0 for k in selected}
    for path in sorted((STORE/tag).glob("*.npz")):
        check_stop()
        cfg,x,lines=read(path)
        parts={}
        for key,version in versions.items():
            if not np.array_equal(rules(**cfg["rules"][key]),rules(**game_rules(version))):
                raise ValueError("指定した版と対局の条件が異なる "+key)
            parts[list(cfg["rules"]).index(key)]=key
        rows=[]
        for i,(row,line) in enumerate(zip(x,lines)):
            key=parts.get(int(row[0]))
            if key is None:
                continue
            counts[key]+=1
            values=[int(row[C[k]]) for k in ("start","result","reason","final","phases","plies")]
            datum=[key,selected[key],path.name,i,*values,float(row[C["score"]]),line.tolist()]
            rows.append(json.dumps(datum,separators=(",",":"),allow_nan=False))
        if not rows:
            raise ValueError("対象局がありません")
        done=subprocess.run(["node",str(HERE)],check=True,timeout=720,
                            input=("\n".join(rows)+"\n").encode("utf8"),stdout=subprocess.PIPE)
        checked=json.loads(done.stdout)
        if sum(v["games"] for v in checked.values())!=len(rows):
            raise ValueError("照合件数が違います")
        print(path.name,len(rows),flush=True)
        blocks[path.name]=sha(path)
        for key,details in checked.items():
            t=totals.setdefault(key,{})
            for name,v in details.items():
                t[name]=[a+b for a,b in zip(t.get(name,[0]*len(v)),v)] if isinstance(v,list) else t.get(name,0)+v
    if not blocks or any(totals[k]["games"]!=n or not n for k,n in counts.items()):
        raise ValueError("未完了")
    base=ROOT.parent/"packages"/"engine"/"src"
    return dict(tag=tag,versions=versions,checked=totals,blocks=blocks,
                engine={p.name:sha(p) for p in sorted(base.glob("*.ts"))},verifier=sha(HERE))


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("variants",nargs="+",help="旧版v13、試験版はwave=frontier-b1など")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if not re.fullmatch(r"[-a-zA-Z0-9_]+",o.tag):
        p.error("試験名")
    selected={v.partition("=")[0]:v.partition("=")[2] or None for v in o.variants}
    low_priority()
    result=inspect(o.tag,selected)
    print(result["checked"])
    if o.report:
        store("replayed-"+o.tag,result)


if __name__=="__main__":
    main()
