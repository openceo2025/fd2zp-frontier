"""配布版で分岐させた90通りを別のエンジンで検査。FRONTIER_EVEN=1 で実行。"""
import argparse
from collections import Counter
from itertools import product
import json

from .arena import sha
from .core import REASONS, ROOT, State, rules, EVEN
from .edition import edition, game_rules
from .evidence import store
from .short_web import move
from .train import low_priority, check_stop

SOURCE=ROOT/'reports/frontier-next/web-even.json'
NAMES=['chess','go','reversi']
ACTIONS=['e3-play','e3-hold','beta-hold','e3-auto','beta-auto']
PAIRS=[('e3-play','e3-hold'),('e3-hold','beta-hold'),('e3-auto','beta-auto')]


def summary(groups):
    games={key:[g[key] for g in groups] for key in ACTIONS}
    def describe(rows):
        scores=[r['score'] for r in rows]
        return dict(n=len(rows),wld=[scores.count(q) for q in (1,0,.5)],cut=scores.count(None),
                    declares=sum(r['turns'][0][1] is not None for r in rows),
                    by_move=dict(Counter(r['move'] for r in rows)))
    def contrast(a,b):
        rows=[(g[a]['score'],g[b]['score']) for g in groups if
              g[a]['score'] is not None and g[b]['score'] is not None]
        return dict(more=sum(x>y for x,y in rows),same=sum(x==y for x,y in rows),less=sum(x<y for x,y in rows),
                    cut=len(groups)-len(rows),same_turns=sum(g[a]['turns']==g[b]['turns'] for g in groups))
    all_rows=[r for rows in games.values() for r in rows]
    return dict(actions={k:describe(v) for k,v in games.items()},
                distinct=len({(r['sample'],json.dumps(r['turns'])) for r in all_rows}),
                distinct_rules=len({(r['sample'],r['branch'].split('-')[0],json.dumps(r['turns'])) for r in all_rows}),
                copy_play=sum(g['e3-play']['turns'][0]==g['e3-auto']['turns'][0] for g in groups),
                same_placement=sum(g['e3-play']['turns'][0][0]==g['e3-auto']['turns'][0][0] for g in groups),
                contrast={x+' vs '+y:contrast(x,y) for x,y in PAIRS})


def verify(entry,card,ru):
    start=NAMES.index(card['start'])
    s=State(start,ru)
    for m in card['moves']:
        if m not in s.moves():raise ValueError(('開始手順',m))
        s.apply(m)
    begin=s.info()
    actor=begin['turn']
    if (begin['stage']!=0 or begin['phase']!=2 or begin['phasePly']!=2 or begin['mode']!=(start+1)%3
        or 'WB'[actor]!=entry['side'] or entry['sample']!=card['id']):
        raise ValueError(('割付',begin))
    variant,forced=entry['branch'].split('-')
    original=s.copy()
    if card['turn'] not in s.moves():raise ValueError('着手')
    original.apply(card['turn'])
    if original.info()['stage']!=int(variant=='e3'):
        raise ValueError('同じ着手での宣言可否')
    if forced!='auto' and entry['turns'][0]!=[card['turn'],(start+2)%3 if forced=='play' else None]:
        raise ValueError('指定した行動が違う')
    seq=[]
    for played in entry['turns']:move(s,seq,played)
    end=s.info()
    if end['stage']!=2:raise ValueError('未終局')
    score=None if end['reason']==9 else .5 if end['winner']==2 else int(end['winner']==actor)
    if (score!=entry['score'] or end['ply']!=entry['ply'] or entry['final']!=NAMES[end['mode']]
        or entry['reason']!=('cut' if score is None else REASONS[end['reason']])):
        raise ValueError(('終局の照合',end,entry['reason']))
    return len(entry['turns'])


def verify_all(source):
    data=json.loads(source.read_text(encoding='utf8'))
    spec=data['spec']
    editions=[edition('frontier-b1'),edition('frontier-study-e3')]
    if (spec['editions']!=editions or spec['limit']!=400 or spec['sims']!=[8,64,256]
        or [c['id'] for c in spec['samples']]!=[3165,18,2094] or data['actions']!=ACTIONS):
        raise ValueError('試験条件')
    settings={key:rules(**game_rules(v)) for key,v in zip(['beta','e3'],editions,strict=True)}
    for name,signature in spec['assets'].items():
        if sha(ROOT.parent/'apps/web/src/game/portable'/name)!=signature:
            raise ValueError('配布物の不一致')
    table={}
    steps=0
    for row in data['rows']:
        check_stop()
        key=row['sample'],row['id'],row['sims']
        branch=row['branch']
        card=next(c for c in spec['samples'] if c['id']==row['sample'])
        pack=table.setdefault(key,{})
        if branch in pack or branch not in ACTIONS:raise ValueError('分岐')
        steps+=verify(row,card,settings[branch.split('-')[0]])
        pack[branch]=row
    if (set(table)!=set(product([3165,18,2094],['a50','b40'],[8,64,256]))
        or any(set(pack)!=set(ACTIONS) for pack in table.values())):
        raise ValueError('組合せ')
    result=summary(list(table.values()))
    if result['distinct']!=data['distinct']:raise ValueError('重複')
    return dict(source=sha(source),n=len(data['rows']),steps=steps,total=result,
                cases={str(c['id']):summary([g for k,g in table.items() if k[0]==c['id']])
                       for c in spec['samples']})


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--report',action='store_true')
    a=p.parse_args()
    if not EVEN:p.error('FRONTIER_EVEN=1')
    low_priority()
    results=verify_all(SOURCE)
    print(results['n'],results['steps'],results['total']['distinct'],results['total']['contrast'])
    if a.report:store('web-even-check',results)


if __name__=='__main__':main()
