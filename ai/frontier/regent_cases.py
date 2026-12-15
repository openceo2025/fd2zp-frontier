"""観測された守り・攻めの増分をWebの実装と照合するため、入口だけを抽出する。"""
import argparse
import hashlib
import json

import numpy as np

from .regent import GROUPS,ROOT,parts,sources,low_priority

DIR=ROOT/"data/regent"


def read(tag):
    path=ROOT/f"reports/frontier-next/regent-quiet-{tag}.json"
    doc=json.loads(path.read_text(encoding="utf8"))
    files,_,records=sources(tag,GROUPS[tag])
    if files!=doc["inputs"]:raise ValueError("入口")
    rows=[]
    for p in sorted((DIR/tag/doc["source"][:12]).glob("*.npz")):
        with np.load(p,allow_pickle=False) as f:rows.extend(f["x"])
    x=np.stack(rows)
    if hashlib.sha256(x.tobytes()).hexdigest()!=doc["sha"] or len(records)!=len(x):raise ValueError("規則")
    a,b=parts(x)
    # 3手目までの出口または5手勝ちが新たに可能になった全入口。先に件数と通し番号を照合する。
    answers=[]
    for j,(info,work,seq) in enumerate(zip(a[:,2],b,records,strict=True)):
        if not np.any((info[0,:2]==0)&(info[1,:2]>0)):continue
        answers.append(dict(tag=tag,key=seq[2],index=j,src=doc["source"],prefix=seq[3].tolist(),
                            counts=info[:,:5].tolist(),work=work[:3].tolist()))
    return answers


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--source",choices=["pure","even","both"],default="both")
    arg=p.parse_args()
    tags=("pure","even") if arg.source=="both" else (arg.source,)
    answers=[x for t in tags for x in read(t)]
    file=DIR/("guard-"+arg.source+".json")
    text=json.dumps(answers,separators=(",",":"))+"\n"
    if not file.exists():file.write_text(text,encoding="utf8")
    if file.read_text(encoding="utf8")!=text:raise ValueError("抽出")
    print(file,len(answers))


if __name__=="__main__":
    low_priority()
    main()
