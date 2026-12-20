"""王手を解いたときの早い切り返し。選択肢と3手詰めの両方を数える。"""
import argparse
import ctypes as ct
import hashlib
import json
from functools import lru_cache

import numpy as np

from .arena import STORE, read, sha
from .core import ROOT, rules, ptr
from .evidence import REPORT, files, store
from .force import K, DIR, HEADER, fingerprint, proof_library


def source():
    return hashlib.sha256((ROOT/"proof/check_exit.cpp").read_bytes()+HEADER.read_bytes()).hexdigest()


@lru_cache(maxsize=1)
def library():
    lib = proof_library("check_exit",source())
    lib.check_exit.argtypes=[ct.c_void_p,ct.c_void_p,ct.c_int,ct.c_void_p]
    lib.check_exit.restype=ct.c_int
    return lib


def options(ru, line):
    a = np.ascontiguousarray(line,dtype=np.uint16)
    out = np.zeros(3,dtype=np.int32)
    n = library().check_exit(ptr(ru),ptr(a),len(a),ptr(out))
    if n < 1:
        raise ValueError(("対局の再生または初手",n))
    return tuple(map(int,out))


def count(tag):
    prior=json.loads((REPORT/f"arena-{tag}.json").read_text(encoding="utf8"))
    reference=prior["details"]["reply15f4"]["access"][2][1]
    actual=json.loads((REPORT/f"force-{tag}.json").read_text(encoding="utf8"))
    key="reply15f4"
    scores=actual["variants"][key]["results"]["start"]
    if actual["files"]!=files(STORE/tag) or not actual["full"]:
        raise ValueError("対局ファイルが違います")
    cells=np.zeros((2,2,2),np.int64)
    proof_games=quiet_games=0
    proof_states=quiet_states=0
    for f in sorted((STORE/tag).glob("*.npz")):
        cfg,x,lines=read(f)
        ru=rules(**cfg["rules"][key])
        for j in np.flatnonzero((x[:,1]==2)&(x[:,4]!=9)&(x[:,7]>=2)):
            cells[options(ru,lines[j])]+=1
        with np.load(DIR/tag/key/(f.stem+"-full.npz"),allow_pickle=False) as a:
            if str(a["digest"])!=fingerprint()+sha(f):
                raise ValueError("詰みの証明が古い")
            t=a["block"]
        # 変更直後に王手なら、従来の3手詰めに対するどの応手も終局前である。
        # そこから囲碁へ出られれば3手目のチェスの詰みは成立しなくなる。
        # 王手でない移行も含め、勝ちが少なくとも一度残る局を数える。
        start=t[t[:,K["phase"]]==1]
        proven=start[start[:,K["force"]]>0]
        quiet=proven[proven[:,K["quiet"]]>0]
        proof_states+=len(proven)
        quiet_states+=len(quiet)
        proof_games+=len(np.unique(proven[:,K["game"]]))
        quiet_games+=len(np.unique(quiet[:,K["game"]]))
    if (int(cells.sum()),int(cells[0].sum()))!=(reference["n"],reference["never"]):
        raise ValueError("現行の変更機会と不一致")
    if (proof_games,quiet_games)!=(scores["forced"]["games"],scores["quiet"]["games"]):
        raise ValueError("現行の3手詰めと不一致")
    return dict(tag=tag, source=source(), inputs=actual["files"], games=int(cells.sum()),
                never=int(cells[0].sum()), recovered=int(cells[0].sum()-cells[0,0,0]),
                afterEntryOnly=int(cells[0,:,1].sum()), cells=cells.tolist(),
                proven=proof_games, quiet=quiet_games, positions=proof_states,
                quietPositions=quiet_states)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    results={}
    for tag in ("trial3","trial64","trial256"):
        r=count(tag)
        print(tag,{k:v for k,v in r.items() if k not in ("inputs","source")})
        results[tag]=r
    if o.report:
        store("check-exit",results)
