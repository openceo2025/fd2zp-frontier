"""強制勝ちの探索幅を制限したら3手の筋を見つけられるか。人工的な候補抽出モデル。
python -m frontier.glance cold --report
python -m frontier.glance pure wave --report
"""
import argparse
import ctypes as ct
from functools import lru_cache
from hashlib import sha256
import json
from math import comb,prod

import numpy as np

from .arena import STORE,read,sha
from .core import ROOT, State, rules, ptr
from .edition import game_rules
from .evidence import store
from .force import DIR, K, HEADER, fingerprint, process, proof_library, scan
from .measure import C
from .short_web import move
from .train import low_priority, check_stop

WIDTHS=(1,2,3,5)
REPORT=ROOT/'reports'/'frontier-next'
COLS=24


def digest():
    return sha256((ROOT/'proof'/'glance.cpp').read_bytes()+HEADER.read_bytes()).hexdigest()


@lru_cache(maxsize=1)
def library():
    f=proof_library('glance',digest())
    if f.glance_width()!=COLS:
        raise ValueError('読み取り形式が違う')
    p,i=ct.c_void_p,ct.c_int
    f.glance.argtypes=[p,i,p,i,p,i]
    f.glance.restype=i
    return f


def finish(n,m,b):
    """n個のうちm個が正解。非復元でb個取って少なくとも1つ当たる確率。"""
    if not 0<=m<=n or b<0:
        raise ValueError('候補数が不正')
    k=min(n,b)
    return 1-comb(n-m,k)/comb(n,k)


def chance(p,b):
    """各候補を調べたときの成功確率。全候補から異なるb個を選ぶ。"""
    if b<0:
        raise ValueError('幅')
    k=min(len(p),b)
    terms=[1]+[0]*k
    for j,v in enumerate(p):
        if not 0<=v<=1:
            raise ValueError('確率')
        for i in range(min(k,j+1),0,-1):
            terms[i]+=(1-v)*terms[i-1]
    return max(0.,min(1.,1-terms[k]/comb(len(p),k)))


def branches(row):
    nr=int(row[2])
    if not row[3] or nr>max(WIDTHS):
        return []
    return row[4:4+4*nr].reshape(nr,4).tolist()


def probability(table,b,checks):
    if b not in WIDTHS:
        raise ValueError('探索幅')
    p=[]
    for v in table:
        if checks and not v[1]:
            continue
        if not v[3] or v[2]>b:
            p.append(0.)
        else:
            p.append(prod(finish(c if checks else n,m,b) for _,n,c,m in branches(v)))
    return chance(p,b)


def enumerate_switches(ru,start,seq):
    if start not in (1,2) or ru.dtype!=np.float32 or ru.shape!=(24,) or len(seq)>805:
        raise ValueError('列挙の入力')
    line=np.ascontiguousarray(seq,dtype=np.uint16)
    data=np.zeros((700,COLS),np.int32)
    params=np.ascontiguousarray(ru)
    n=library().glance(ptr(params),start,ptr(line),len(line),ptr(data),data.size)
    if n<0:
        raise ValueError(('再現できない',n))
    return data[:n].copy()


def inspect(ru,start,seq,event):
    prefix=seq[:int(event[K["decision"]])]
    table=enumerate_switches(ru,start,prefix)
    won=table[table[:,3]>0]
    if (len(table)!=event[K['legal']] or len(won)!=event[K['force']] or not len(won)
        or len(won)-int(won[:,1].sum())!=event[K['quiet']] or event[K['chosen']] not in won[:,0]):
        raise ValueError('3手詰めの検算失敗')
    for v in won:
        if not v[2] or any(not 0<m<=c<=n for _,n,c,m in branches(v)):
            raise ValueError('応手の集計')
    p=[[probability(table,b,q) for b in WIDTHS] for q in [False,True]]
    marker=sha256(bytes([start])+np.asarray(prefix,dtype='<u2').tobytes()).hexdigest()
    return dict(root=marker,ply=int(event[K['ply']]),options=len(table),check=int(table[:,1].sum()),
                wins=len(won),min_replies=int(won[:,2].min()),hit=int(event[K['hit']]),p=p,
                examples=[dict(move=int(x[0]),check=bool(x[1]),n=int(x[2]),reply=branches(x)) for x in won])


def per_game(ru,start,seq,score,events,skip,labels,group):
    result=[]
    for seat,side in enumerate((1,0)):  # 囲碁・リバーシとも黒先
        rows=[e for e in events if e[K['who']]==side and e[K['force']]>0 and e[K['ply']]>skip]
        win=inspect(ru,start,seq,min(rows,key=lambda x:x[K['ply']])) if rows and score is not None else None
        played=score if not seat or score is None else 1-score
        result.append(dict(score=played,start=start,group=group,seat=seat,style=labels[seat],win=win))
    return result


def web(tag):
    path=REPORT/(tag+'.json')
    data=json.loads(path.read_text(encoding='utf8'))
    old=tag=='cold'
    if old:
        plan=data['spec']['edition']
        opening=None
    else:
        doc=json.loads((REPORT/'web-starts-frontier-b1.json').read_text(encoding='utf8'))
        plan=doc['trial']
        if data['spec']['opponent']['trial']!=plan:
            raise ValueError('版')
        opening=[None]*3+doc['starts']
    ru=rules(**game_rules(plan))
    rows=[]
    ids=set()
    for i,g in enumerate(data['games' if old else 'lines']):
        if not old and g['opening']<3:
            continue
        check_stop()
        gkey=(g['model'],g['sims'],g['start']) if old else (g['opening'],)
        key=(*gkey,g['depth'],g['seat'])
        if key in ids:
            raise ValueError('割付の重複')
        ids.add(key)
        start=g['start']
        entry=g['entry']
        head=[] if old else opening[g['opening']]['turns']
        if start==0:
            if entry['tactics']:
                raise ValueError('チェス開始に変更付きの詰みはない')
            continue
        if not old and (len(head)!=6 or opening[g['opening']]['start']!=start):
            raise ValueError('開始の照合')
        state=State(start,ru)
        seq=[]
        for turn in head+entry['line']:
            move(state,seq,turn)
        end=state.info()
        if (end['stage']!=2 or end['winner']!=entry['finish']['winner']
            or end['ply']!=entry['finish']['ply'] or end['mode']!=entry['finish']['mode']):
            raise ValueError('終了の照合')
        score=None if end['reason']==9 else .5 if end['winner']==2 else float(end['winner']==1)
        if (score if g['seat']==0 or score is None else 1-score)!=entry['score']:
            raise ValueError('得点')
        events=[] if score is None else scan(ru,start,seq,False)
        web_style=g['model']+'-'+str(g['sims']) if old else 'A50-64'
        order=['reader'+str(g['depth']),web_style]
        if g['seat']:order.reverse()
        rows+=per_game(ru,start,seq,score,events,len(head),order,gkey)
    if len(ids)!=(108 if old else 576):
        raise ValueError('足りない棋譜')
    return dict(file=path.name,sha=sha(path),rule=plan,skip=0 if old else 6,all_games=len(ids)),rows


def arena(tag,key,threads):
    paths=sorted((STORE/tag).glob('*.npz'))
    if not paths:
        raise ValueError(tag)
    def cached(p):
        return [path for kind in ['full','short'] if
                (path:=DIR/tag/key/(p.stem+'-'+kind+'.npz')).exists()]
    if not all(cached(p) for p in paths):
        process(tag,key,threads,False)
    plan=None
    rows=[]
    files={}
    size=0
    skip=16 if tag.startswith('trial') else 0
    for path in paths:
        check_stop()
        cfg,x,lines=read(path)
        pick=list(cfg['rules']).index(key)
        if plan is None:
            plan=cfg['rules'][key]
        if plan!=cfg['rules'][key] or plan['order']!=1 or plan['again'] or plan['changes']!=2:
            raise ValueError('宣言後は相手からの循環固定版専用')
        ru=rules(**plan)
        files[path.name]=sha(path)
        with np.load(cached(path)[0],allow_pickle=False) as z:
            if str(z['digest'])!=fingerprint()+files[path.name]:
                raise ValueError('検算対象が違う')
            events=z['block']
        index={}
        for row in events[events[:,K['force']]>0]:
            j=int(row[K['game']])
            if x[j,C['job']]!=pick or x[j,C['result']]!=row[K['winner']]:
                raise ValueError('検算元')
            index.setdefault(j,[]).append(row)
        for j in np.flatnonzero(x[:,C['job']]==pick):
            size+=1
            s=x[j]
            start=int(s[C['start']])
            if start==0:continue
            line=lines[j]
            score=None if s[C['reason']]==9 else float(1+s[C['result']])/2
            group=sha256(bytes([start])+np.asarray(line,dtype='<u2').tobytes()).hexdigest()
            names=cfg['nets']
            if len(names) not in (1,2):
                raise ValueError('選手')
            labels=[names[0],names[-1]]
            if not s[C["a_first"]]:labels.reverse()
            rows+=per_game(ru,start,line,score,index.get(j,()),skip,labels,group)
    return dict(files=files,rule=plan,all_games=size,skip=skip),rows

def cell(rows):
    valid=[r for r in rows if r["score"] is not None]
    with_hit=[r for r in valid if r["win"]]
    events=[r["win"] for r in with_hit]
    spec=dict(n=len(rows),valid=len(valid),groups=len({t["group"] for t in valid}),events=len(events),
              distinct=len({e["root"] for e in events}),hit=sum(e["hit"] for e in events))
    if not valid:return spec
    spec["score"]=float(np.mean([r["score"] for r in valid]))
    if not events:return spec
    rem=np.array([1-r["score"] for r in with_hit])
    probs=np.array([e["p"] for e in events])
    spec.update(dict(one_response=sum(e["min_replies"]==1 for e in events),lost=int((rem==1).sum()),
                     other_score=int((rem>0).sum()),full_gain=float(rem.sum()/len(valid)),
                     choices=float(np.median([e["options"] for e in events])),
                     checking=float(np.median([e["check"] for e in events])),
                     discover=probs.mean(axis=0).tolist(),
                     nonzero=np.sum(probs>1e-12,axis=0).tolist(),
                     gain=((probs*rem[:,None,None]).sum(axis=0)/len(valid)).tolist()))
    return spec


def ranked(samples):
    """正解1件と不正解1件の全ての組。等値は半分。"""
    pos=sorted(x for x,y in samples if y)
    neg=sorted(x for x,y in samples if not y)
    from bisect import bisect_left,bisect_right
    concordant=sum((bisect_left(neg,x)+bisect_right(neg,x))/2 for x in pos)
    pairs=len(pos)*len(neg)
    return dict(pos=len(pos),neg=len(neg),pairs=pairs,credit=concordant,
                auc=concordant/pairs if pairs else None)


def discrimination(rows):
    found=[r for r in rows if r["win"]]
    data={}
    for key,calc in [
            ('density',lambda e:e["wins"]/e["options"]),
            ('legal',lambda e:e["p"][0][WIDTHS.index(3)]),
            ('check',lambda e:e["p"][1][WIDTHS.index(3)])]:
        pairs=[]
        sub={}
        for v in found:
            e=v["win"]
            p=round(calc(e),12)
            y=e["hit"]
            pairs.append((p,y))
            sub.setdefault((v["start"],v["style"]),[]).append((p,y))
        total=ranked(pairs)
        parts={f'{k[0]}-{k[1]}':ranked(a) for k,a in sorted(sub.items())}
        n=sum(t['pairs'] for t in parts.values())
        hits=sum(t['credit'] for t in parts.values())
        total.update(strata=parts,within=hits/n if n else None,within_pairs=n,
                     brier=sum((p-y)**2 for p,y in pairs)/len(pairs) if pairs else None)
        data[key]=total
    return data


def summarize(rows):
    return dict(
        all=cell(rows),discriminate=discrimination(rows),
        by_start_seat={f"{s}-{a}":cell([r for r in rows if (r["start"],r["seat"])==(s,a)])
                       for s in [1,2] for a in [0,1]},
        by_style={k:cell([r for r in rows if r["style"]==k]) for k in sorted({r["style"] for r in rows})},
        examples=[r for r in rows if r["win"]][:4])


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("key",nargs="?")
    p.add_argument("--threads",type=int,choices=[1,2,3,4],default=2)
    p.add_argument("--report",action="store_true")
    args=p.parse_args()
    low_priority()
    if args.tag in ("short-web","cold"):
        source,rows=web(args.tag)
        name=args.tag
    else:
        if not args.key:p.error("案を指定")
        source,rows=arena(args.tag,args.key,args.threads)
        name=args.tag+"-"+args.key
    result=summarize(rows)
    print(name, {k:result["all"][k] for k in ['n','events','distinct','hit']})
    print({k:v['within'] for k,v in result['discriminate'].items()})
    if args.report:
        store("glance-"+name,dict(input=source,proof=digest(),check=fingerprint(),
            widths=WIDTHS,filters=["legal","check"],summary=result))


if __name__=="__main__":main()
