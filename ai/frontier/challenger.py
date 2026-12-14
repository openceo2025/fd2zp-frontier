"""PC内だけで動く対人用。標準入出力だけを使い、一局ごとの状態や対局履歴を保存しない。"""
import ctypes as C
import json
import os
from pathlib import Path
import sys

# 研究用プロセスと重なっても GPU や他のエンジンは使わない。
os.environ["CUDA_VISIBLE_DEVICES"]=""
import numpy as np
import torch

from .core import State, lib, NGL, NPL, ROOT, rules, TO, KEEP, PASS
from .edition import game_rules
from .net import Net,fast

EVAL=C.CFUNCTYPE(C.c_int,C.POINTER(C.c_uint64),C.POINTER(C.c_float),C.POINTER(C.c_int),C.c_int,C.POINTER(C.c_float))
lib.st_think.argtypes=[C.c_void_p,C.c_int,EVAL]
lib.st_think.restype=C.c_int


def predict(path):
    data=torch.load(path,map_location="cpu",weights_only=True)
    net=Net(**data["cfg"])
    net.load_state_dict(data["net"])
    net=fast(net,half=False)

    @EVAL
    @torch.inference_mode()
    def eval_one(p,g,i,n,out):
        try:
            arr=np.ctypeslib.as_array
            pl=torch.from_numpy(arr(p,(1,NPL)))
            gl=torch.from_numpy(arr(g,(1,NGL)))
            _,policy,v=net.trunk(net.planes(pl).float().to(memory_format=torch.channels_last),gl)
            w=v[0,:3].softmax(0)
            scores=arr(out,(n+1,))
            scores[0]=float(w[0]-w[2])
            scores[1:]=policy[0].numpy()[arr(i,(n,))]
            return 1
        except Exception:
            return 0
    return eval_one


def put(s,m,external=False):
    if type(m) is not int or m<0 or m>TO+2 or s.info()["stage"]==2:
        raise ValueError("終局済みか、棋譜が不正")
    legal=s.moves()
    if m not in legal:
        # チェスへ戻れない段階ではC++の探索が駒種をまとめている。
        # 実際の駒種と在庫の合法性は TypeScript 版の対局エンジンで確認する。
        same=legal[(legal>=0x8000)&(legal<PASS)&((legal&63)==(m&63))]
        if not (external and 0x8000<=m<0x8180 and len(same)==1 and same[0]>>6&7==5):
            raise ValueError("棋譜に不正な手")
        m=int(same[0])
    s.apply(m)


def replay(request,version):
    start,moves,sims=request["start"],request["turns"],request["sims"]
    if request["edition"]!=version["id"] or type(start) is not int or start not in range(3) or sims not in (8,64,256):
        raise ValueError("設定")
    if not isinstance(moves,list) or len(moves)>=399:
        raise ValueError("手数")
    s=State(start,rules(**game_rules(version)))
    for m,to in moves:
        if type(m) is not int or m>PASS:
            raise ValueError("着手")
        put(s,m,True)
        if s.info()["stage"]==1:
            if to is not None and (type(to) is not int or to not in range(3)):
                raise ValueError("変更")
            put(s,KEEP if to is None else TO+to)
        elif to is not None:
            raise ValueError("変更できない手")
    if s.info()["stage"]!=0:
        raise ValueError("対局済み")
    return s


def reply(request,version,engine):
    s=replay(request,version)
    def play():
        m=lib.st_think(s.h,request["sims"],engine)
        put(s,m)
        return m
    m=play()
    choice=play() if s.info()["stage"]==1 else KEEP
    return {"move":m,"to":choice-TO if choice>=TO else None}


def main():
    torch.set_num_threads(2)
    torch.set_num_interop_threads(1)
    versions=json.loads(sys.argv[1])
    if "id" in versions: # 従来の1版だけの呼び出しも許可
        versions={versions["id"]:versions}
    file=(ROOT/"models"/"lab"/sys.argv[2]).resolve()
    if not file.is_relative_to((ROOT/"models"/"lab").resolve()) or file.suffix!=".pt":
        raise ValueError("対人用モデル")
    engine=predict(file)
    for line in sys.stdin:
        try:
            x=json.loads(line)
            result={"ready":True} if x=={"hello":True} else reply(x,versions[x["edition"]],engine)
        except Exception as exc:
            print("対人用AI",type(exc).__name__,str(exc)[:80],file=sys.stderr,flush=True)
            result={"error":True}
        print(json.dumps(result),flush=True)


if __name__=="__main__":
    main()
