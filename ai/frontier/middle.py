"""2番目のルールに入った人が何度ずつ指せたか。パスを含む。"""
import argparse
import numpy as np

from .contrast import read
from .evidence import store
from .reader import DATA,DEPTHS,read as replay
from .short_table import report as validate
from .train import low_priority


def describe(x):
    # start, reason, score, number of phases, len1, len2, final
    if not len(x):raise ValueError("開始ルールが欠けています")
    t=x[x[:,1]!=9]
    cut=len(x)-len(t)
    if not len(t):return dict(n=len(x),cut=cut)
    changed=t[t[:,3]>1]
    if len(changed) and not np.all(changed[:,5]>0):
        raise ValueError("2番目の手数が不正です")
    immediate=changed[(changed[:,3]==3)&(changed[:,5]==1)]
    def score(a):
        if not len(a):return None
        return float(np.where((a[:,4]%2)==0,a[:,2],1-a[:,2]).mean())
    def bucket(a):
        if not len(a):return None
        return [float(v) for v in np.quantile(a,[.25,.5,.75])]
    return dict(n=len(x),cut=cut,first=float(t[:,2].mean()),reached=len(changed),
                no_change=int(len(t)-len(changed)),one=int(sum(changed[:,5]==1)),
                one_to_third=len(immediate),to_third=int(sum(changed[:,3]==3)),
                both_twice=int(sum(changed[:,5]>=4)),
                response_score=score(changed),response_one_to_third=score(immediate),
                plies=bucket(changed[:,5]),final=[int(sum(t[:,6]==j)) for j in range(3)])


def table(rows):
    return [describe(rows[rows[:,0]==i]) for i in range(3)]


def short(tag):
    ref=validate(tag)
    result={}
    for key in ref["by_rule"]:
        result[key]={}
        for d in DEPTHS:
            cfg,x,_=replay(DATA/tag/f"{key}-{d}-{d}.npz")
            if cfg["rules"]["again"]:raise ValueError("手番")
            result[key][str(d)]=table(x[:,[0,4,3,7,8,9,6]])
    return result


def neural(tag):
    opts,env,data=read(tag)
    result={}
    for i,(key,rule) in enumerate(opts.items()):
        if rule["again"]:raise ValueError("手番")
        result[key]={}
        for g,x in data.items():
            q=x[x[:,0]==i]
            if not np.all((q[:,7]<2)|(np.where(q[:,9]%2==1,1,-1)==q[:,28])):
                raise ValueError("宣言の手番")
            a=q[:,[1,4,3,7,9,10,5]].astype(float)
            a[:,2]=(a[:,2]+1)/2
            result[key][g]=table(a)
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("tag")
    p.add_argument("--short",action="store_true")
    p.add_argument("--report",action="store_true")
    o=p.parse_args()
    if not o.tag.replace("-","").isalnum():raise ValueError("保存先")
    low_priority()
    result=short(o.tag) if o.short else neural(o.tag)
    for k,data in result.items():
        for g,q in data.items():
            if not o.short or g=="5":print(k,g,[(r.get("one_to_third"),r.get("both_twice"),r.get("reached")) for r in q])
    if o.report:store("middle-"+("short-" if o.short else "")+o.tag,dict(tag=o.tag,by_rule=result))


if __name__=="__main__":main()
