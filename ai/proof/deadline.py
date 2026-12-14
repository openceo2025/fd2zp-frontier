"""v1.3 の期限の該当局面を選び、手順をファイル化。TS側の検証に成功した場合だけ証明になる。"""
from pathlib import Path
import argparse
import hashlib
import json
import sys
import subprocess
import numpy as np

AI=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(AI))
from frontier.core import State,rules
from frontier.build import VS
from frontier.arena import V13,read,sha
from frontier.train import low_priority

OUT=AI/"data"/"proof"
SOURCE=Path(__file__).with_suffix(".cpp")


def compile_exe(source=SOURCE):
    files=[source,AI/"engine"/"rules.hpp",AI/"engine"/"endings.hpp"]
    code=hashlib.sha256(b"".join(p.read_bytes() for p in files)).hexdigest()
    name=source.stem+"-"+code[:12]
    dest=OUT/(name+".exe")
    if not dest.exists():
        OUT.mkdir(parents=True,exist_ok=True)
        bat=VS/"Auxiliary"/"Build"/"vcvars64.bat"
        cmd=(f'"{bat}" >nul && cl /nologo /std:c++20 /O2 /EHsc /MD /utf-8 /arch:AVX2 '
             f'"{source}" /Fe:{name}.exe /Fo:{name}.obj /link /STACK:33554432')
        r=subprocess.run(f'cmd /s /c "{cmd}"',cwd=OUT,capture_output=True,text=True,encoding="cp932",errors="replace")
        if r.returncode:
            raise RuntimeError(r.stdout+r.stderr)
    return dest,code


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag",default="due-b",nargs="?")
    p.add_argument("--depth",type=int,default=9)
    p.add_argument("--limit",type=int,default=180000)
    p.add_argument("--left",type=int,default=9)
    o=p.parse_args()
    low_priority()
    exe,code=compile_exe()
    if not 2<=o.depth<=48 or not 5<=o.left<=11 or not 1<=o.limit<50000000:
        p.error("探索範囲が不正です")
    inp=AI/"data"/"initiative"/o.tag/"000000.npz"
    cfg,x,lines=read(inp)
    ru=rules(**V13)
    assert np.array_equal(ru,rules(**cfg["rule"])) and cfg["deadline"]
    with np.load(inp,allow_pickle=False) as a:
        e=a["events"]
        k={n:i for i,n in enumerate(a["schema"].tolist())}
    assert len(e)==cfg["total"]
    selected={}
    for j,t in enumerate(e):
        if t[k["start"]]!=0 or t[k["mode"]]!=1:
            continue
        before=lines[j*4][:int(t[k["token"]])]
        s=State(0,ru)
        for mv in before: s.apply(mv)
        if s.board().count(".")>o.left+1: continue
        selected[j]=before.tolist()
    raw=f"{o.depth} {o.limit} {o.left} "+" ".join(map(str,ru))+"\n"
    raw+="".join(f'{j} {len(moves)} '+" ".join(map(str,moves))+"\n" for j,moves in selected.items())
    print("eligible",len(selected),flush=True)
    worker=subprocess.run([str(exe)],input=raw,capture_output=True,text=True,check=True,timeout=1700)
    hits=[]
    for line in worker.stdout.splitlines():
        j,change,delay,states,n,*moves=map(int,line.split())
        print(j,"forced alternatives",change,"avoids",delay,"visited",states,"winning moves in tree",n)
        if len(moves)!=n: raise ValueError(line[:90])
        hits.append(dict(scene=j,start="chess",before=selected[j],change=change,delay=delay,
                         states=states,moves=moves))
    summary=dict(checkpoint=sha(inp),solver=code,conditions=vars(o),selected=len(selected),candidates=hits)
    dest=OUT/f"due-{o.tag}-{o.left}-{o.depth}-{o.limit}.json"
    text=json.dumps(summary,allow_nan=False,separators=(",",":"))
    if dest.exists() and dest.read_text(encoding="utf8")!=text:
        raise ValueError("探索結果が異なります")
    dest.write_text(text,encoding="utf8")
    print(dest)


if __name__=="__main__":
    main()
