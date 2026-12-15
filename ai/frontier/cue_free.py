"""64の宣言問題で、着手そのものを選べたときの宣言を検算する。
別の着手でも短い勝ち、短い負け、どちらも確定しない場合を区別する。
"""
from collections import defaultdict, Counter
from contextlib import redirect_stdout
from hashlib import sha256
import io
import json

from .evidence import REPORT,store
from .train import low_priority
from .trump import calculate,F


def analyze():
    low_priority()
    def read(n):
        return json.loads((REPORT/(n+'.json')).read_text(encoding="utf8"))
    questions=read('cue-questions')
    rows=read('cues-pure-wave')['records']
    js=read('cue-models')
    if js["digest"]!=sha256(json.dumps(questions,separators=(",",":")).encode()).hexdigest():
        raise ValueError("問題")
    def key(e): return e["sample"],e["game"],e["token"]
    clusters=defaultdict(list)
    for i,r in enumerate(rows):
        if (questions[i]["line"][-1]!=r["move"] or questions[i]["ans"]!=r["cut"]):
            raise ValueError("対応しない設問")
        clusters[key(r)].append(i)
    with redirect_stdout(io.StringIO()):
        pos={key(e):e for e in calculate('pure','wave',1) if key(e) in clusters}
    if len(pos)!=len(clusters):
        raise ValueError("該当局面が見つかりません")
    summary={}
    for label,model,j in [('actual',None,None)]+[
            (m["name"]+"-"+str(budget),m,j)
            for m in js['models'] for j,budget in enumerate((8,64,256))]:
        count=Counter()
        cases=[]
        for identity,ids in clusters.items():
            e=pos[identity]
            if model:
                ans=[model['answers'][i][j] for i in ids]
                picks={tuple((t['free']['move'],t['free']['to'])) for t in ans}
                if len(picks)!=1 or any(t['sims']!=int(label.split('-')[1]) for t in ans):
                    raise ValueError("同じ手番での選択が一致しません")
                m,to=picks.pop()
                if to not in (0,None):
                    raise ValueError("他の種目")
                fire=to is not None
            else:
                m,fire=e['actual'],e['change']
            a=[r for r in e['table'] if r[0]==m]
            if len(a)!=1 or (fire and a[0][F["offer"]]!=1):
                raise ValueError("未知の手")
            who="a" if fire else "b"
            status="win" if a[0][F[who+"5"]] else "loss" if a[0][F[who+"Loss"]] else "open"
            on=any(rows[k]['move']==m for k in ids)
            count[("question_" if on else "other_")+status]+=1
            cases.append(dict(indices=ids,move=m,fire=fire,status=status,question=on))
        summary[label]=dict(count=dict(count),cases=cases)
        print(label,dict(count))
    return dict(tag="pure",key="wave",size=len(clusters),results=summary)


if __name__=="__main__":
    store("cue-free",analyze())
