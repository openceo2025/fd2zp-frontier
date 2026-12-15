"""切るか待つかで勝ちと負けが逆になる短手数の局面を、簡単な判断で解けるか。"""
import argparse
from collections import defaultdict
from contextlib import redirect_stdout
import ctypes as ct
from functools import lru_cache
from hashlib import sha256
import io
import json
import numpy as np

from .arena import read, STORE
from .core import ROOT, ptr, rules
from .evidence import store
from .force import HEADER, proof_library
from .train import low_priority
from .trump import F, calculate


@lru_cache(maxsize=1)
def reader():
    src=ROOT/"proof/cues.cpp"
    lib=proof_library("cues",sha256(src.read_bytes()+HEADER.read_bytes()).hexdigest())
    lib.read_cues.argtypes=[ct.c_void_p,ct.c_void_p,ct.c_int,ct.c_void_p]
    lib.read_cues.restype=ct.c_int
    return lib


def signs(ru,line):
    t=np.ascontiguousarray(line,dtype=np.uint16)
    out=np.empty(4,np.int32)
    if t.ndim!=1 or ru.shape!=(24,) or ru.dtype!=np.float32 or not ru.flags.c_contiguous:
        raise ValueError("棋譜かルール")
    r=reader().read_cues(ptr(ru),ptr(t),len(t),ptr(out))
    if r:
        raise ValueError(("手順を検査できません",r))
    return out.tolist()


def points(e):
    return (e['sample'], e['game'])


def gather(tag,key,threads):
    with redirect_stdout(io.StringIO()):
        entries=[e for e in calculate(tag,key,threads) if e['phase']==2]
    if not entries or any(e['start']!=1 for e in entries):
        raise ValueError("囲碁開始")
    count=0
    records=[]
    previous=None
    for e in entries:
        count+=int(e['table'][:,F['offer']].sum())
        for row in e['table']:
            if row[F['offer']]!=1:
                continue
            cut=bool(row[F['a5']] and row[F['bLoss']])
            wait=bool(row[F['b5']] and row[F['aLoss']])
            if not cut and not wait:
                continue
            if cut and wait:
                raise ValueError("両方が勝ち")
            stem,j=points(e)
            if previous!=stem:
                cfg,x,lines=read(STORE/tag/(stem+".npz"))
                ru=rules(**cfg["rules"][key])
                previous=stem
            m=int(row[0])
            prefix=list(map(int,lines[j][:e['token']]))
            check,n,w,b=signs(ru,prefix+[m])
            records.append(dict(sample=stem,game=j,token=e['token'],step=e['step'],
                move=m,actor=e['actor'],cut=cut,lossIfNever=bool(row[F['cLoss']]),
                sameMove=m==e['actual'],actualCut=e['change'] if m==e['actual'] else None,
                check=bool(check),replies=n,kings=[w,b],mate=bool(row[F['a3']])))
    base=dict(games=len(set(map(points,entries))),turns=len(entries),options=count)
    return base,records


def summary(rows):
    y=[e for e in rows if e["cut"]]
    n=[e for e in rows if not e["cut"]]
    def rate(nums):
        return sum(nums)/len(nums) if nums else None
    def test(fn):
        wants=sum(bool(fn(e)) for e in y)
        waits=sum(not fn(e) for e in n)
        correct=defaultdict(list)
        for e in rows:
            correct[points(e)].append(e['cut']==fn(e))
        return dict(cutHit=wants,waitHit=waits,
                    mean=(wants+waits)/len(rows) if rows else None,
                    balanced=(wants/len(y)+waits/len(n))/2 if y and n else None,
                    byGame=rate([rate(score) for score in correct.values()]))
    return dict(rows=len(rows),games=len(set(map(points,rows))),
                turns=len({(*points(e),e['token']) for e in rows}),cut=len(y),wait=len(n),
                check=test(lambda e:e['check']),one=test(lambda e:e['replies']==1),
                mate=test(lambda e:e['mate']))


def report(tag,key,threads=1):
    low_priority()
    base,records=gather(tag,key,threads)
    actual=[r for r in records if r['sameMove']]
    right=[r for r in actual if r['actualCut']==r['cut']]
    out=dict(tag=tag,key=key,base=base,all=summary(records),
             withLossIfNever=summary([r for r in records if r['lossIfNever']]),
             played=summary(actual),playedCorrect=len(right),
             playedCorrectCut=sum(r['cut'] for r in right),records=records)
    return out


def export_beta(out):
    if (out["tag"],out["key"])!=("pure","wave"):
        raise ValueError("Web版β1だけ")
    current=None
    targets=[]
    for i,e in enumerate(out["records"]):
        if current!=e["sample"]:
            current=e["sample"]
            _,_,lines=read(STORE/"pure"/(current+".npz"))
        origin=list(map(int,lines[e["game"]][:e["token"]]))
        targets.append(dict(i=i,line=origin+[e['move']],ans=e["cut"]))
    path=ROOT/"reports/frontier-next/cue-questions.json"
    text=json.dumps(targets,separators=(",",":"))+"\n"
    if path.exists():
        if path.read_text(encoding="utf8")!=text:
            raise ValueError("検算用の手順が違います")
    else:
        path.write_text(text,encoding="utf8")


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("tag")
    ap.add_argument("key")
    ap.add_argument("--threads",type=int,default=1,choices=range(1,5))
    ap.add_argument("--report",action="store_true")
    ap.add_argument("--web",action="store_true")
    args=ap.parse_args()
    out=report(args.tag,args.key,args.threads)
    print(out['base'],out['all'],out['played']['rows'],out['playedCorrect'])
    if args.web:
        export_beta(out)
    if args.report:
        store("cues-"+args.tag+"-"+args.key,out)
