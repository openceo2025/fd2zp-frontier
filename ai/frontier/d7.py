"""A50 64を相手にした白の24手目。勝ち筋を知らない状態で各AIが選ぶ手を記録。"""
import argparse
import json

from .cold import SetPlayer, CONFIG, spec
from .core import State, TO, ROOT, rules
from .edition import game_rules
from .evidence import REPORT, store
from .short_web import move
from .reader import rank
from .train import low_priority

KEY='86fe9d52fa74d81570'
SAMPLE=ROOT/'data/browser/short'/(KEY+'-2-5-1.json')


def source():
    if SAMPLE.exists():
        return json.loads(SAMPLE.read_text(encoding='utf8'))
    rows=json.loads((REPORT/'short-web.json').read_text(encoding='utf8'))['lines']
    return next(v for v in rows if (v["opening"],v["seat"],v["depth"])==(2,1,5))


def compare(player,ru,turns):
    s=State(2,ru)
    line=[]
    for t in turns:
        move(s,line,t)
    out={}
    for depth in (2,3,5):
        _,best=rank(ru,2,line,depth)
        m,to,_,_=best[0]
        out[f'd{depth}']=[m,to-TO if to>=TO else None]
    for model,sims in CONFIG:
        player.model,player.sims=model,sims
        out[f'{model}-{sims}']=player.from_web(2,turns)
    return dict(ply=len(turns)+1,choices=out)


def test(player):
    info=spec(player)
    data=source()
    a=data['entry']
    turns=a['line']
    if [data[k] for k in ('key','opening','seat','depth','start')]!=[KEY,2,1,5,2] or len(turns)!=28:
        raise ValueError('対象棋譜の不一致')
    if a['score']!=1 or a['finish']!=dict(reason='checkmate',winner=0,mode=0,ply=28):
        raise ValueError('終局の不一致')
    ru=rules(**game_rules(info['edition']))
    cases={str(n):turns[:n-1] for n in (24,25,26,27,28)}
    if turns[23]!=[33133,None] or turns[24]!=[33099,None]:
        raise ValueError('Pf6 Pd2の検査')
    cases['25k']=turns[:23]+[[0x8000+45,None]]
    cases['26k']=cases['25k']+[turns[24]]
    measurements={}
    for k,branch in cases.items():
        row=compare(player,ru,branch)
        measurements[k]=row
        if k.isdigit():
            idx=int(k)-1
            actor='A50-64' if idx%2==0 else 'd5'
            if row['choices'][actor]!=turns[idx]:
                raise ValueError(('実戦の再現に失敗',k))
        print(k,row['choices'],flush=True)
    return dict(config=info,game=data,cases=measurements)


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--report',action='store_true')
    a=p.parse_args()
    low_priority()
    with SetPlayer() as rival:
        data=test(rival)
    if a.report:store('d7',data)
