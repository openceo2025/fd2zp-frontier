"""追加学習と2つの変更機構を同条件で比べ、一案を確認用に凍結。
FRONTIER_EVEN=1. 事前手順は docs/FRONTIER_EXPERIMENT.md の「一つの版で確認戦」。
"""
import argparse
import json
import math

import numpy as np

from .arena import sha, STORE
from .contrast import read
from .core import ROOT, rules
from .design import plan
from .evidence import files, store, REPORT
from .precision import validate
from .shortlist import MODELS, NEXT, risk, access_cost
from .train import low_priority


ALL = MODELS + NEXT
SCHOOL = ('0-0','1-1','0-1')
ACADEMY = ('2-2','3-3','2-3')
BRIDGE = ('0-0','1-1','2-2','3-3','0-1','2-3')
TABLE = BRIDGE + ('0-2','0-3','1-2','1-3')
RUNS = {
    'shortlist': (NEXT,('0-0','1-1'),240,20,527681),
    'windows': (MODELS,('0-0','1-1'),120,16,284708),
    'even': (MODELS,('0-0','1-1'),120,16,361478),
    'bridge': (ALL,BRIDGE,200,32,1621073),
    'trial64': (ALL,TABLE,800,64,2715083),
    'trial3': (ALL,TABLE,400,3,3512099),
    'trial256': (ALL,TABLE,400,256,4510289),
}


def validate_sources(tag, prior):
    opts, env, data = read(tag)
    models, groups, n, sims, seed = RUNS[tag]
    validate(env, data, len(opts), n)
    if set(env) != set(groups):
        raise ValueError('対局組の不一致')
    full = tag.startswith('trial')
    for q,g in enumerate(groups):
        e = env[g]
        names = list(dict.fromkeys(models[int(i)] for i in g.split('-')))
        settings = dict(sims=sims,noise_plies=16,noise=1.,consult=3,nets=names,
                        checksums=[sha(ROOT/f'models/{model}.pt') for model in names],
                        pro=[4000,7,3] if sims in (16,20) else [5000,8,4],
                        judge=[12000,8,8] if sims in (16,20) else [20000,10,16],
                        focus=[[0,0,0],[0,0,0]],features='cycle-2',paired_variants=True)
        if full:
            settings['full_reads']=True
        if e['settings'] != settings:
            raise ValueError(('条件の不一致',g,e['settings']))
        for i,(s,_) in enumerate(e['blocks']):
            if s!=seed+q*100003+i*10000*1009 or s%0x1234567 in prior:
                raise ValueError('乱数の重複または試験条件の変更')
            prior.add(s%0x1234567)
    spec = json.loads((STORE/f'{tag}.json').read_text(encoding='utf8'))
    if spec!=opts or list(spec)!=list(opts):
        raise ValueError('対局条件の違い')
    return opts,env,data


def cell(x):
    # 開始、席の両方を必ず均等にし、乱数単位で分散を求める。
    mu, var = [], []
    for m in range(3):
        rows = []
        for a in (0,1):
            y=x[(x[:,1]==m)&(x[:,2]==a)]
            cut=y[:,4]==9
            p=.5+.5*y[:,3].astype(float)
            if len(y)<2 or not np.isin(p[~cut],[0,.5,1]).all() or not np.isin(y[~cut,5],[0,1,2]).all():
                raise ValueError('対局結果')
            rows.append(np.column_stack([np.where(cut,0,p),np.where(cut,1,p)]
                         +[(~cut)&(y[:,5]==i) for i in range(3)]))
        v=np.stack(rows)
        mu.append(v.mean((0,1)))
        var.append(v.var(1,ddof=1).sum(0)/(4*v.shape[1]))
    return np.array(mu),np.array(var)


def compare(data, access, groups):
    def result(values):
        mu,var=map(np.stack,zip(*values))
        return risk(mu.mean(0),var.sum(0)/len(values)**2)
    rows={g:cell(x) for g,x in data.items()}
    if access['overall'][0]['n']!=sum(int((x[:,4]!=9).sum()) for x in data.values()):
        raise ValueError('着手機会の分母')
    by_generation=[result([rows[k] for k in subset]) for subset in groups]
    return dict(**access_cost(access),pooled=result(list(rows.values())),
                strata=by_generation,point=all(v['point'] for v in by_generation),
                max_risk=max(v['worst'] for v in by_generation),
                cut=sum(int((x[:,4]==9).sum()) for x in data.values()),
                matchups={k:result([v]) for k,v in rows.items()})


def collect(tag,prior):
    opts,env,data=validate_sources(tag,prior)
    path=ROOT/f'data/access/{tag}.json'
    access=json.loads(path.read_text(encoding='utf8'))
    groups=[SCHOOL,ACADEMY] if tag=='bridge' else [(k,) for k in data]
    rows={key:compare({g:x[x[:,0]==j] for g,x in data.items()},access[key],groups)
          for j,key in enumerate(opts)}
    meta=dict(settings=env,files=files(STORE/tag),access=sha(path),games=sum(map(len,data.values())))
    return opts,rows,meta


def rank(rows,k):
    x=rows[k]
    return x['max_risk'],x['pooled']['worst'],k


def joker(rows,k):
    x=rows[k]
    return (1 if x['floor'] is None else -x['floor'],
            2 if x['never'] is None else x['never'],rank(rows,k))


def nominate(sources):
    seats={}
    opts={}
    known=set()
    def add(tag,k,why):
        r=sources[tag][0][k]
        code=rules(**r).tobytes()
        if code in known or k in opts:
            raise ValueError('指名重複')
        known.add(code)
        opts[k]=r
        seats[k]=dict(source=tag,why=why)
    for tag,k in (('shortlist','v13'),('shortlist','wave'),('even','even3')):
        add(tag,k,'control')
    for tag,extra in [('shortlist',None),('windows','counter'),('even','even_from')]:
        options,rows,_=sources[tag]
        ordered=sorted((k for k,r in options.items()
                        if (not extra or extra in r) and rules(**r).tobytes() not in known),
                       key=lambda k:rank(rows,k))
        n=2 if tag=='shortlist' else 1
        for k in ordered[:n]:
            add(tag,k,'robust')
        if tag=='shortlist':
            top=ordered[n:n+math.ceil((len(ordered)-n)/2)]
            add(tag,min(top,key=lambda k:joker(rows,k)),'joker')
    if len(seats)!=8:
        raise ValueError('候補不足')
    return opts,seats


def choose(rows):
    candidates=[k for k in rows if k!='v13']
    eligible=[k for k in candidates if rows[k]['point']]
    if not eligible:
        limit=min(rows[k]['max_risk'] for k in candidates)+.01
        eligible=[k for k in candidates if rows[k]['max_risk']<=limit+1e-12]
    k=min(eligible,key=lambda k:joker(rows,k))
    return dict(eligible=eligible,name=k,point=rows[k]['point'])


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--result',action='store_true')
    p.add_argument('--report',action='store_true')
    a=p.parse_args()
    low_priority()
    prior=set()
    source={tag:collect(tag,prior) for tag in ('shortlist','windows','even')}
    path=REPORT/'shortlist-actual.json'
    if json.loads(path.read_text(encoding='utf8'))['rules']!=source['shortlist'][0]:
        raise ValueError('追加学習の照合を先に実施')
    opts,seats=nominate(source)
    output=dict(assigned=seats,rules=opts,shortlist=sha(path),sources={tag:v[2] for tag,v in source.items()},
                estimates={tag:v[1] for tag,v in source.items()})
    print('bridge',seats)
    if not a.result:
        if a.report:
            store('bridge-plan',output)
            plan('bridge',opts)
        return
    recorded=REPORT/'bridge-plan.json'
    if json.loads(json.dumps(output))!=json.loads(recorded.read_text(encoding='utf8')):
        raise ValueError('事前の8案の指名と不一致')
    actual,rows,info=collect('bridge',prior)
    if opts!=actual or list(opts)!=list(actual):
        raise ValueError('実施した対局と指名した案が異なります')
    winner=choose(rows)
    print('確認',winner)
    for k,v in rows.items():
        r=v['pooled']
        print(k,v['cut'],np.round(np.array([*r['first'],r['gap'],*r['finals'],v['max_risk'],
                        v['floor'] or 0,v['never'] or 0])*100,2))
    if a.report:
        k=winner['name']
        store('bridge-result',dict(plan=sha(recorded),rules=opts,source=info,observations=rows,selected=winner))
        plan('frozen',{k:opts[k]})
        plan('domain-main',{name:opts[name] for name in dict.fromkeys(['v13','wave',k])})


if __name__=='__main__':main()
