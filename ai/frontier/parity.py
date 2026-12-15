"""plain a2〜a21の10組。隣接する偶奇で差が出るか。後から決めた診断。"""
import argparse
import math

import numpy as np

from .arena import STORE
from .contrast import read
from .design import plain
from .evidence import files, store
from .precision import validate
from .train import low_priority


def cell(score):
    # 各系列の先後を等分し、同じ乱数の全比較を先に平均した後のSE。
    if score.ndim!=2 or score.shape[0]!=2 or score.shape[1]<4 or score.shape[1]%2:
        raise ValueError('先後と系列が均等でありません')
    s=score.reshape(2,-1,2)
    se=math.sqrt(float(s.var(axis=1,ddof=1).sum())/(16*s.shape[1]))
    return dict(value=float(s.mean()),models=score.mean(axis=1).tolist(),se=se)


def assess(x):
    if x.ndim!=4 or x.shape[:2]!=(20,2) or x.shape[-1]<29 or np.any(x[...,4]==9):
        raise ValueError('20案の全対局が必要')
    v=.5+.5*x[...,3].astype(float)
    if not np.isin(v,[0,.5,1]).all():raise ValueError('得点')
    fired=((x[...,7]>1)&(x[...,9]==np.arange(2,22)[:,None,None]))
    odd=v[1::2]
    even=v[::2]
    # 奇数の左右に偶数がある3〜19手では、両側の平均も引く。
    diff=odd[:-1]-(even[1:]+even[:-1])/2
    return dict(games=v.size,per_threshold=v.mean((1,2)).tolist(),on_threshold=fired.sum((1,2)).tolist(),
                odd=cell(odd.mean(0)),even=cell(even.mean(0)),
                difference=cell((odd-even).mean(0)),interior=cell(diff.mean(0)),
                per_pair=(odd-even).mean((1,2)).tolist())


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--report',action='store_true')
    a=p.parse_args()
    low_priority()
    opts,env,data=read('plain')
    validate(env,data,len(opts),120)
    if opts!=plain() or set(env)!={'0-0','1-1'} or not all(e['settings']['paired_variants'] for e in env.values()):
        raise ValueError('対象が違います')
    vs=[]
    for j in range(2,22):
        k='a'+str(j)
        if opts[k]!=dict(opts['k1h3'],hold1=j):
            raise ValueError('他にも変更があります')
        vs.append(list(opts).index(k))
    panel=np.stack([data[g].reshape(120,3,len(opts),-1) for g in ('0-0','1-1')])
    out=[]
    for m in range(3):
        x=np.take(panel[:,:,m],vs,axis=2).transpose((2,0,1,3))
        out.append(assess(x))
        print(m,out[-1]['difference'],out[-1]['interior'])
    if a.report:
        store('parity-plain',dict(source=files(STORE/'plain'),by_start=out))


if __name__=='__main__':main()
