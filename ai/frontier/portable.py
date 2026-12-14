"""端末専用の自己対局AI。チェックポイントを配らず、推論に使う係数だけを半精度で書き出す。"""
import os
os.environ["CUDA_VISIBLE_DEVICES"]=""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import torch

from .core import ROOT
from .net import Net,fast


def read(path):
    raw=torch.load(path,weights_only=True,map_location="cpu")
    if raw["cfg"] not in ({"blocks":5,"c":96},{"blocks":8,"c":128}):
        raise ValueError("5段96chまたは8段128ch専用です")
    model=Net(**raw["cfg"])
    model.load_state_dict(raw["net"])
    return fast(model,False),raw["progress"]


@torch.no_grad()
def convert(net):
    arrays=[]
    def emit(w,b):
        if w.shape[0]%8:
            raise ValueError("8本単位")
        # [出力,入力,(行,列)] を [出力/8,入力,(行,列),8] に詰める。
        block=w.reshape(w.shape[0]//8,8,*w.shape[1:]).movedim(1,-1)
        arrays.extend([block.numpy().reshape(-1),b.numpy().reshape(-1)])
    def dense(m,pad=0):
        w=m.weight.flatten(1)
        b=m.bias
        if pad:
            w=torch.cat((w,torch.zeros(pad,w.shape[1])))
            b=torch.cat((b,torch.zeros(pad)))
        emit(w,b)
    dense(net.g1)
    bn=net.n0
    gain=bn.weight/(bn.running_var+bn.eps).sqrt()
    emit(net.g2.weight*gain[:,None],(net.g2.bias-bn.running_mean)*gain+bn.bias)
    emit(net.inp.weight*gain[:,None,None,None],torch.zeros_like(gain))
    for block in net.body:
        for layer in (block.c1,block.c2,block.se.a,block.se.b):
            emit(layer.weight,layer.bias)
    dense(net.pc)
    dense(net.po,1)
    dense(net.pg,3)
    dense(net.vc)
    # 推論側は各マスに32chを続けて並べている。
    v=net.v1
    board=v.weight[:,:2048].reshape(192,32,64).transpose(1,2).reshape(192,2048)
    emit(torch.cat([board,v.weight[:,2048:]],1),v.bias)
    dense(net.vo)
    flat=np.concatenate(arrays).astype('<f2')
    if not np.isfinite(flat).all():
        raise RuntimeError("範囲外")
    return flat


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    p=argparse.ArgumentParser()
    p.add_argument("model",help="例 lab/seed-b/s040")
    p.add_argument("out",type=Path)
    o=p.parse_args()
    torch.set_num_threads(2)
    src=ROOT/"models"/(o.model+".pt")
    model,history=read(src)
    coeffs=convert(model).tobytes()
    o.out.write_bytes(coeffs)
    print(json.dumps(dict(source=sha(src.read_bytes()),sha256=sha(coeffs),bytes=len(coeffs),
                          games=history["games"],positions=history["evals"])))

if __name__=="__main__":
    main()
