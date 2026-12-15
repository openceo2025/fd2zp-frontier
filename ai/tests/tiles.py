"""別の全列挙、整数の表の結合、各手数で実際に打てる盤を1つずつ取り出す。"""
from collections import defaultdict,Counter
from functools import lru_cache
from itertools import product
from hashlib import sha256
from pathlib import Path
from math import comb,factorial
import json
import os
import subprocess
import sys

BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE))
from frontier.build import VS

DATA=BASE/"data"/"tiles"
REPORT=BASE/"reports"/"frontier-next"


def actual():
    DATA.mkdir(exist_ok=True,parents=True)
    src=Path(__file__).with_suffix(".cpp")
    stamp=sha256(src.read_bytes()).hexdigest()[:12]
    exe=DATA/("tiles-"+stamp+(".exe" if os.name=="nt" else ""))
    if not exe.exists():
        if os.name=="nt":
            bat=VS/"Auxiliary"/"Build"/"vcvars64.bat"
            cmd=f'"{bat}" >nul && cl /nologo /O2 /std:c++20 /EHsc /utf-8 "{src}" /Fo:"{exe.with_suffix(".obj")}" /Fe:"{exe}"'
            subprocess.run(f'cmd /s /c "{cmd}"',cwd=DATA,check=True)
        else:
            subprocess.run(["c++","-O3","-std=c++20",str(src),"-o",str(exe)],check=True)
    flags=subprocess.BELOW_NORMAL_PRIORITY_CLASS if os.name=="nt" else 0
    return [list(map(int,row.split()))for row in subprocess.check_output([str(exe)],creationflags=flags).splitlines()]


def halves(items):
    # 2区画の順番に関して対称なので、対角線の外だけ2倍。
    numbers=Counter()
    codes={}
    for i,(b,w,p,q,c,l)in enumerate(items):
        for j in range(i+1):
            u,v,x,y,n,r=items[j]
            k=(b+u,w+v,min(5,p+x),min(5,q+y))
            numbers[k]+=c*n*(1+(i!=j))
            if k not in codes:codes[k]=(l,r)
    totals=Counter()
    examples={}
    # もう片方については、必要以上の着点がある順序対をすべてまとめる。
    for (b,w,p,q),n in numbers.items():
        for i in range(p+1):
            for j in range(q+1):
                k=b,w,i,j
                totals[k]+=n
                examples[k]=codes[b,w,p,q]
    for moves in range(16,65):
        count=0
        chosen=None
        for (b,w,p,q),n in numbers.items():
            k=(moves+1)//2-b,moves//2-w,5-p,5-q
            count+=n*totals[k]
            if k in examples and chosen is None:chosen=codes[b,w,p,q]+examples[k]
        if count:yield moves,count,chosen


@lru_cache(None)
def options(n):
    v=0
    for q,r,b,h in product(range(2),range(3),range(3),range(3)):
        left=n-1
        ways=n
        for k in (q,r,b,h):
            if k>left:
                ways=0
                break
            ways*=comb(left,k)
            left-=k
        v+=ways
    return v


def main():
    target=json.loads((REPORT/"tiles.json").read_text(encoding="utf8"))
    records=actual()
    raw=json.dumps([v[:5]for v in records],separators=(",",":")).encode()
    if (sha256(raw).hexdigest()!=target["digest"] or len(records)!=target["bins"] or
        sum(v[4]for v in records)!=target["valid"]):raise ValueError("4×4の全列挙が一致しません")
    print("independent tiles",len(records),flush=True)
    total=orders=0
    examples={}
    for row,(moves,count,chosen)in zip(target["rows"],halves(records),strict=True):
        b,w=(moves+1)//2,moves//2
        n=count*options(b)*options(w)
        if row!=dict(plies=moves,colors=str(count),black=str(options(b)),white=str(options(w)),boards=str(n)):
            raise ValueError(moves)
        total+=n
        orders+=n*factorial(b-1)*factorial(w-1)
        examples[moves]=chosen
    if (str(total),str(orders))!=(target["total"],target["histories"]):raise ValueError("合計")
    path=REPORT/"tiles-sample.json"
    content=json.dumps(examples,indent=2)+"\n"
    if path.exists() and path.read_text(encoding="utf8")!=content:raise ValueError("例の相違")
    if not path.exists():path.write_text(content,encoding="utf8")
    print("boards",total,"counts",len(examples))

if __name__=="__main__":main()
