"""固定4選手10組の開始別成績と、開始を知って選手を選べる場合の小さなゲーム。
1試験ずつ、事前に凍結した一案だけを採点する。実物の対局を解いた値とは異なる。
"""
import argparse
import json

import numpy as np

from .bridge import ALL, RUNS, TABLE, validate_sources
from .arena import sha, STORE
from .evidence import files, store, REPORT
from .matrix import solve
from .precision import contrast, ends
from .train import low_priority


def scores(x):
    # 途中までの判定値は使わず、打切りの割当数は保つ。
    cut=x[:,4]==9
    p=(1+x[:,3].astype(float))/2
    if not np.isin(p[~cut],[0,.5,1]).all():
        raise ValueError('得点')
    return np.column_stack([np.where(cut,0,p),np.where(cut,1,p)])


def split_table(data,m):
    if set(data)!=set(TABLE) or m not in range(3):
        raise ValueError('4選手の全対局が必要')
    z=[[None]*4 for _ in range(4)]
    for g,x in data.items():
        i,j=map(int,g.split('-'))
        a=x[x[:,1]==m]
        if len(a)<8 or len(a)%4 or not np.array_equal(a[:,2],np.arange(len(a))%2):
            raise ValueError('先後の順序')
        if i==j:
            z[i][i]=scores(a)
        else:
            z[i][j]=scores(a[a[:,2]==1])
            z[j][i]=scores(a[a[:,2]==0])
    return z


def bounds(train,test):
    # 前半だけで作った混合。検査側では混合を固定し、全ての相手の純戦略を試す。
    p,q,value=solve(train.mean(2))
    row=[]
    col=[]
    for j in range(len(test)):
        row.append(ends([(float(w),*test[i][j].T) for i,w in enumerate(p)]))
        col.append(ends([(float(w),*test[j][i].T) for i,w in enumerate(q)]))
    def range_for(l,h):
        return [min(v[l] for v in row),max(v[h] for v in col)]
    return dict(row=p.tolist(),column=q.tolist(),training=value,
                vs_columns=row,vs_rows=col,raw=range_for('worst','best'),
                normal=range_for('lo','hi'),bounded=range_for('bounded_lo','bounded_hi'))


def table(z):
    n=len(z)
    if not n or any(len(row)!=n for row in z):
        raise ValueError('正方表')
    all_cells=[]
    first=[]
    held=[]
    used=[]
    for row in z:
        if any(x is None or len(x)%2 or len(x)<4 or x.shape[1]!=2 for x in row):
            raise ValueError('分割不能')
        used.append([len(x) for x in row])
        all_cells.append([x.mean(axis=0) for x in row])
        first.append([x[:len(x)//2].mean(axis=0) for x in row])
        held.append([x[len(x)//2:] for x in row])
    limits=np.array(all_cells)
    m=limits.mean(2)
    p,q,v=solve(m)
    return dict(n=used,mid=m.tolist(),limits=limits.tolist(),row=p.tolist(),column=q.tolist(),
                restricted=v,cut_bounds=[solve(limits[:,:,a])[2] for a in (0,1)],
                guaranteed=m.min(1).tolist(),exposed=m.max(0).tolist(),
                self=np.diag(m).tolist(),cell_mean=float(m.mean()),
                holdout=bounds(np.array(first),held))


def result(data):
    primary=contrast(data)
    charts=[table(split_table(data,m)) for m in range(3)]
    values=[c['restricted'] for c in charts]
    return dict(primary=primary,within=contrast({k:data[k] for k in TABLE[:4]}),
                by_match={k:contrast({k:x}) for k,x in data.items()},
                by_generation=[contrast({k:data[k] for k in group}) for group in
                               (('0-0','1-1','0-1'),('2-2','3-3','2-3'))],
                players=list(ALL),charts=charts,values=values,span=float(np.ptp(values)))


def collect(tag):
    if tag not in ('trial64','trial3','trial256'):
        raise ValueError('計画外の対局名')
    recorded=REPORT/'bridge-result.json'
    locked=json.loads(recorded.read_text(encoding='utf8'))
    k=locked['selected']['name']
    prior=set()
    for t in ('shortlist','windows','even','bridge','trial64','trial3','trial256'):
        if t.startswith('trial') and t!=tag:
            _,groups,_,_,seed=RUNS[t]
            for j in range(len(groups)):
                prior.add((seed+j*100003)%0x1234567)
        elif t!=tag:
            validate_sources(t,prior)
    opts,env,data=validate_sources(tag,prior)
    if opts!={k:locked['rules'][k]}:
        raise ValueError('候補が変更された')
    return dict(tag=tag,games=sum(map(len,data.values())),edition=opts,source=sha(recorded),
                settings=env,files=files(STORE/tag),**result(data))


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('tag')
    p.add_argument('--report',action='store_true')
    a=p.parse_args()
    low_priority()
    v=collect(a.tag)
    for k in ('primary','within'):
        b=v[k]
        print(k,b['cut'],[round(50*(r['worst']+r['best']),2) for r in b['first']],b['check'])
    for i,k in enumerate(v['charts']):
        print(i,round(100*k['restricted'],2),np.round(np.array(k['holdout']['normal'])*100,2))
    if a.report:
        store('test-'+a.tag,v)
