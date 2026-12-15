"""β1の初期配置から、学習なしの限られた深さと配布2モデルを直接比較する。"""
import argparse
import json
import subprocess
import time

from .short_web import Opponent, play, digest, REPORT, ROOT, FOLDER, sample
from .reader import DEPTHS, WIDTH, fingerprint
from .edition import game_rules
from .core import rules
from .evidence import store
from .train import low_priority, check_stop

DIR=ROOT/'data'/'browser'/'cold'
JS=ROOT/'browser'/'set.mjs'
CONFIG=[('A50',64),('A50',256),('B40',64),('B40',256),('A50',8),('B40',8)]


class SetPlayer(Opponent):
    def __enter__(self):
        self.child=subprocess.Popen(['node',str(JS)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
            text=True,encoding="utf8",cwd=ROOT,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        self.initial=self.receive()
        return self

    def from_web(self,start,turns,check=False):
        data=dict(start=start,turns=turns,check=check,model=self.model,sims=self.sims)
        self.child.stdin.write(json.dumps(data)+'\n')
        self.child.stdin.flush()
        return self.receive()


def spec(rival):
    t=json.loads((REPORT/'web-match-frontier-b1.json').read_text(encoding='utf8'))['spec']
    if t['assets']!=rival.initial['assets'] or t['trial']!=rival.initial['trial']:
        raise ValueError('配布版の試験条件と違います')
    return dict(edition=t['trial'],assets=t['assets'],helper=digest(JS.read_text(encoding='utf8').encode()),
                reader=fingerprint(),depths=list(DEPTHS),width=WIDTH)


def code(info):
    return digest(json.dumps(info,sort_keys=True).encode())[:18]


def schedule():
    for model,sims in CONFIG:
        for start in [2,0,1]:
            for d in reversed(DEPTHS):
                for seat in [1,0]:
                    yield model,sims,start,d,seat


def normalize(entry):
    t=entry['tactics']
    if not t:return entry
    if set(t) not in ({'reader','a50'},{'reader','web'}):
        raise ValueError('戦術の対戦相手を識別できません')
    return dict(entry,tactics=dict(reader=t['reader'],web=t['web'] if 'web' in t else t['a50']))


def compare(rival,info,first,base,verify=False):
    ru=rules(**game_rules(info['edition']))
    row=[]
    begun=time.monotonic()
    for model,sims,start,d,seat in list(schedule())[:first]:
        check_stop()
        rival.model,rival.sims=model,sims
        ref=(model,sims)==CONFIG[0]
        key=f'{code(info)}-{model}-{sims}-{start}-{d}-{seat}'
        path=DIR/(key+'.json')
        origin=FOLDER/f'{base}-{start}-{d}-{seat}.json'
        if ref:
            prior=json.loads(origin.read_text(encoding='utf8'))
            if (prior['start'],prior['opening'],prior['depth'],prior['seat'],prior['key'])!=(start,start,d,seat,base):
                raise ValueError('元データ')
            prev=prior['entry']
        elif path.exists():
            prev=json.loads(path.read_text(encoding='utf8'))['entry']
        elif verify:
            raise ValueError('欠けた対局')
        else:prev=None
        game=normalize(play(rival,ru,dict(start=start,turns=[]),d,seat,prev))
        if prev and game!=normalize(prev):
            raise ValueError('保存した手順の再生が一致しません')
        result=dict(model=model,sims=sims,start=start,depth=d,seat=seat,entry=game)
        if not ref:
            if not prev:
                tmp=path.with_suffix('.pending')
                tmp.write_text(json.dumps(result,separators=(',',':')),encoding='utf8')
                tmp.replace(path)
            if json.loads(path.read_text(encoding='utf8'))!=result:
                raise ValueError('条件の不一致')
        row.append(result)
        print(len(row),model,sims,start,d,seat,game['score'],game['finish']['ply'],
              round(time.monotonic()-begun),flush=True)
    return row


def summarize(rows):
    if [(v['model'],v['sims'],v['start'],v['depth'],v['seat']) for v in rows]!=list(schedule()):
        raise ValueError('全組を完走してください')
    def cell(v):
        values=[r['entry']['score'] for r in v]
        return dict(n=len(v),wld=[values.count(x) for x in (1,0,.5)],cut=values.count(None),
            lines=len({(r['start'],json.dumps(r['entry']['line'])) for r in v}))
    return dict(all=cell(rows),by_model={f'{m}-{s}':cell([r for r in rows if (r['model'],r['sims'])==(m,s)])
                                       for m,s in CONFIG},
                by_depth={str(d):cell([r for r in rows if r['depth']==d]) for d in DEPTHS},
                added=cell(rows[18:]))


def repeat(rival,info,results):
    """得点のあった局だけを初手から両方とも再計算。前の指し手は入力しない。"""
    ru=rules(**game_rules(info['edition']))
    checked=[]
    for i,row in enumerate(results):
        if not row['entry']['score']: continue
        rival.model,rival.sims=row['model'],row['sims']
        v=normalize(play(rival,ru,dict(start=row['start'],turns=[]),row['depth'],row['seat']))
        if v!=row['entry']:
            raise ValueError(('再計算で違う手順',i))
        print('repeated',i,len(v['line']),flush=True)
        checked.append(dict(index=i,line=digest(json.dumps(v['line']).encode()),plies=len(v['line'])))
    return checked


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--report',action='store_true')
    p.add_argument('--verify',action='store_true')
    p.add_argument('--repeat',action='store_true')
    p.add_argument('--first',type=int,default=108)
    a=p.parse_args()
    if not 0<a.first<=108 or ((a.report or a.repeat) and a.first!=108):
        p.error('試験の長さ')
    low_priority()
    DIR.mkdir(exist_ok=True,parents=True)
    with Opponent() as check:
        reference,_,_=sample(check)
    with SetPlayer() as rival:
        info=spec(rival)
        results=compare(rival,info,a.first,code(reference),a.verify or a.repeat)
        if a.repeat:
            checked=repeat(rival,info,results)
    if a.report:
        store('cold',dict(spec=info,reference=code(reference),summary=summarize(results),games=results))
        if a.repeat:
            store('cold-repeated',dict(source=code(info),checked=checked))


if __name__=='__main__':main()
