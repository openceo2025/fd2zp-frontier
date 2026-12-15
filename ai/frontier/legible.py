"""人の検討画面の読み切りに、終局結果を隠した研究局を渡す。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time

import numpy as np

from .arena import ROOT,read,sha,save,STORE
from .balance import clustered_moments
from .branches import BASE
from .core import rules,TO,KEEP
from .edition import edition,game_rules
from .evidence import files,store
from .insight import E
from .joker import load
from .timing_policy import cards,partitions
from .train import low_priority,check_stop

JS=ROOT/"proof"/"legible.mjs"
CACHE=ROOT/"data"/"legible"
TOP=ROOT.parent


def fingerprint():
    sources=[JS,TOP/"apps/server/src/beta-evidence.ts",TOP/"apps/web/src/study/read.ts",
             TOP/"apps/web/src/study/study-move.ts",*sorted((TOP/"packages/engine/src").glob("*.ts"))]
    return hashlib.sha256(b"\0".join(f.read_bytes() for f in sources)).hexdigest()


def setup(tags,version):
    scores=[]
    keep=[]
    all_lines=[]
    configs=[]
    meta,e,_,_,ids=load(tags[0])
    for tag in tags:
        z,ev,y,ok,g=load(tag)
        if (not np.array_equal(e,ev) or not np.array_equal(ids,g) or z["manifest"]!=meta["manifest"]
                or z["source"]!=meta["source"] or z["variant"]!=meta["variant"]):
            raise ValueError("同じ対局でない")
        if any(z['checkpoints']==m["checkpoints"] for m in configs):raise ValueError("同じ読み手")
        scores.append(y)
        keep.append(ok)
        configs.append(z)
        lines=[]
        for path in sorted((BASE/tag).glob("*.npz")):
            lines.extend(read(path)[2])
        if len(lines)!=len(e)*3:raise ValueError("枝の数")
        all_lines.append(lines)
    board=edition(version) if version else None
    wanted=game_rules(board)
    for block in meta["manifest"]:
        path=STORE/meta["source"]/block["file"]
        if sha(path)!=block["sha256"]:raise ValueError("元棋譜が変化")
        a=read(path)[0]["rules"][meta["variant"]]
        if not np.array_equal(rules(**a),rules(**wanted)):raise ValueError("版が違います")
    payload=[]
    for i,r in enumerate(e):
        target,token=[int(r[E[k]]) for k in ("target","token")]
        prefix=all_lines[0][i*3][:token]
        for lines in all_lines:
            for j,act in enumerate((TO+target,KEEP,KEEP)):
                l=lines[i*3+j]
                if int(l[token])!=act or not np.array_equal(l[:token],prefix):
                    raise ValueError("同じ局面でない")
        payload.append([i,version,*[int(r[E[k]]) for k in ("start","phase","ply","side","target")],
                        prefix.tolist()])
    _,pos=cards(wanted,e,all_lines[0])
    groups,_=partitions(ids,pos)
    return payload,e,groups,np.stack(scores,1),np.logical_and.reduce(keep)


def trial(job):
    dest,start,batch,digest=job
    file=dest/f"{start:06}.npz"
    text="".join(json.dumps(r,separators=(",",":"))+"\n" for r in batch).encode("ascii")
    source=hashlib.sha256(text).hexdigest()
    if not file.exists():
        check_stop()
        before=time.monotonic()
        out=subprocess.run(["node",str(JS)],input=text,stdout=subprocess.PIPE,timeout=3600,check=True)
        rows=[json.loads(line) for line in out.stdout.splitlines()]
        if [r[0] for r in rows]!=[z[0] for z in batch]:raise ValueError("順序")
        result=np.array([r[1:] for r in rows],np.int32)
        if result.shape!=(len(batch),2,4):raise ValueError("検査数")
        save(file,engine=digest,source=source,result=result)
        print(dest.name,start,len(batch),round(time.monotonic()-before,1),flush=True)
    with np.load(file,allow_pickle=False) as d:
        if str(d["engine"])!=digest or str(d["source"])!=source:raise ValueError("再開条件")
        return d["result"]


def confirm(tags,version,threads,smoke):
    args=setup(tags,version)
    payload=args[0]
    digest=fingerprint()
    dest=CACHE/("preview" if smoke else "paired")/tags[0]
    step=24
    if smoke:payload=payload[:step]
    jobs=[(dest,i,payload[i:i+step],digest) for i in range(0,len(payload),step)]
    with ThreadPoolExecutor(threads) as pool:
        result=np.concatenate(list(pool.map(trial,jobs)))
    if result.shape!=(len(payload),2,4) or fingerprint()!=digest:raise ValueError("検算条件")
    if smoke:
        print(result[:4])
        return
    if (result[:,:,2]>60000).any():raise ValueError("探索上限")
    return dict(tags=tags,edition=version or "v13",engine=digest,sources={tag:files(BASE/tag) for tag in tags},
                checked=files(dest),**analyze(result,*args[1:]))


def labels(result,h):
    """宣言側の勝ち1・相手の勝ち−1・双方が防げる0・不明2。短い手数を長い読みから逆算しない。"""
    d,clear,n,available=result.transpose(2,0,1)
    if ((n<0)|(n>60000)|(clear<0)|(clear>5)|(abs(d)>5)|((d!=0)&(abs(d)!=clear+1))
            |(available<-1)|(available>2)).any():
        raise ValueError("手数か応手の数")
    return np.where((d!=0)&(abs(d)<=h),np.sign(d),np.where(clear>=h,0,2))


def analyze(result,e,g,x,ok):
    if result.shape!=(len(e),2,4) or x.shape!=(len(e),2,3) or len(ok)!=len(e):
        raise ValueError("比較対象")
    used=e[:,E["actual"]]>0
    low=e[:,E["positional"]]<=.35
    lead=e[:,E["positional"]]>=.65
    mode=e[:,E["mode"]].astype(int)
    q=np.stack([np.stack([e[:,E[branch+str(h)]] for branch in ("now","hold")],1)
                for h in (0,2,3,5)],1)
    def count(m):
        return int(m.sum())
    def avg(y):
        return float(y.mean()) if y.size else None
    def rate(y,z):
        if not len(y):return None
        return clustered_moments(y,z)
    def tally(s,h):
        a,b=labels(result[s],h).T
        known=(a!=2)&(b!=2)
        sole=known&((a==1)^(b==1))
        flip=(a*b==-1)
        better=known&(a>b)
        mask=s.copy()
        mask[s]=sole
        readable=np.where((a==1)[:,None],q[s,:,0],q[s,:,1])
        opposite=np.where((a==1)[:,None],q[s,:,1],q[s,:,0])
        got=readable[sole]-opposite[sole]>=.1
        pick=ok&mask
        fired=result[pick,0,0]
        left=(fired>0)&(fired<=h)
        y=np.where(left[:,None],x[pick,:,0],x[pick,:,1])
        z=np.where(left[:,None],x[pick,:,1],x[pick,:,0])
        return dict(n=count(s),known=count(known),unknown=count(~known),win_or_lose=count(known&(a!=b)),
                    distribution={f"{i}/{j}":count((a==i)&(b==j)) for i in (-1,0,1,2) for j in (-1,0,1,2)},
                    sole_win=count(sole),improve=count(better),use_only=count(sole&(a==1)),
                    wait_only=count(sole&(b==1)),flip=count(flip),fire_wins=count((a>0)&flip),
                    historical_hits=count((used[s]==(a==1))&sole),
                    forecast_hits=got.sum(0).astype(int).tolist(),
                    delayed_reveal=count((~got[:,0])&got[:,1:].any(1)),
                    evaluated=count(pick),points=avg(y),alternative=avg(z),miss_both=count((y==0).all(1)),
                    both_win=count((y==1).all(1)),miss_one_or_more=count((y<1).any(1)),
                    gain=rate((y-z).mean(1),g[pick]))
    def defenses(s):
        a,b=result[s,:,3].T
        return dict(n=count(s),by_counts={f"{i}/{j}":count((a==i)&(b==j))
            for i in (-1,0,1,2) for j in (-1,0,1,2)})
    def collection(s):
        return dict(current=defenses(s),horizon={str(h):tally(s,h) for h in (2,3,5)})
    def condition(h):
        v=labels(result,h)
        est=q[:,(0,2,3,5).index(h)]
        # いずれかの側の勝ちを証明できた分を、証明した側の視点にそろえる。
        win=(v==1)|(v==-1)
        high=(est>=.9)|(est<=.1)
        right=((est>=.9)&(v==1))|((est<=.1)&(v==-1))
        known=win&ok[:,None]
        y=np.where((v==1)[:,None,:],x[:,:,:2],1-x[:,:,:2]).transpose(0,2,1)[known]
        return dict(total=count(win),estimated=count(high),estimated_covered=count(high&(v!=2)),
                    match=count(right),wrong=count(high&win&~right),open=count(high&(v==0)),
                    evaluated=count(known),points=avg(y),both_win=count((y==1).all(1)),
                    both_lose=count((y==0).all(1)))
    every=np.ones(len(e),bool)
    bands=np.digitize(e[:,E["local"]],[16,31])
    return dict(n=len(e),n_pairs=count(ok),clusters=len(np.unique(g)),all=collection(every),
                by_mode=[collection(mode==m) for m in range(3)],
                by_phase=[collection(e[:,E["phase"]]==p) for p in (1,2)],
                under=collection(low),ahead=collection(lead),played=collection(used),
                under_bands=[[collection(low&(e[:,E["phase"]]==p)&(bands==i)) for i in range(3)]
                             for p in (1,2)],calibration={str(h):condition(h) for h in (2,3,5)})


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tags",nargs=2)
    p.add_argument("--edition")
    p.add_argument("--threads",type=int,default=1)
    p.add_argument("--smoke",action="store_true")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if (not 1<=o.threads<=4 or (o.report and o.smoke) or
            any(not re.fullmatch(r"[a-z0-9-]+",n) for n in o.tags)):
        p.error("invalid settings")
    low_priority()
    stats=confirm(o.tags,o.edition,o.threads,o.smoke)
    if stats:
        print(stats["n"],stats["n_pairs"])
        if o.report:store("legible-"+"-".join(o.tags),stats)


if __name__=="__main__":
    main()
