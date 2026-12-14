"""開始ごとの同等性確認に必要な局数を見積もる。対局結果の代用には使わない。"""
from math import sqrt
from statistics import NormalDist
from .balance import FIRST_MIN,FIRST_MAX,GAP,Z


def equivalent(n,span=0.0,draw=0.0,center=.5,steps=2048):
    """3つの独立な得点率が同じ分散の正規分布に従うモデルでの合格率。
    真値は低、中、高の順に等間隔とし、引き分けの分散減少は50%近傍で近似。
    """
    if n<=1 or not 0<=draw<1 or span<0 or steps<=0 or steps%2:
        raise ValueError("局数・幅・引分率・積分点の指定が不正")
    sigma=.5*sqrt((1-draw)/n)
    gap=GAP-Z*sqrt(2)*sigma
    lo=FIRST_MIN+Z*sigma
    hi=FIRST_MAX-Z*sigma
    if lo>=hi or gap<=0:
        return 0.
    laws=[NormalDist(center+i*span/2,sigma) for i in (-1,0,1)]
    def density(x):
        # i が最小値 x のとき、残る2種は x と min(x+gap,hi) の間。
        top=min(x+gap,hi)
        c=[p.cdf(top)-p.cdf(x) for p in laws]
        return sum(p.pdf(x)*c[(i+1)%3]*c[(i+2)%3] for i,p in enumerate(laws))
    def integrate(a,b):
        h=(b-a)/steps
        return (density(a)+density(b)+sum(density(a+j*h)*(4 if j%2 else 2)
                                           for j in range(1,steps)))*h/3
    mid=max(lo,hi-gap)
    return min(1.,integrate(lo,mid)+integrate(mid,hi))


def needed(prob,span=0.,draw=0.,center=.5):
    if span>=GAP or center-span/2<=FIRST_MIN or center+span/2>=FIRST_MAX or not 0<prob<1:
        raise ValueError("目標の内側にある真値を指定してください")
    lo,hi=1,1000000
    while hi>lo+1:
        m=(lo+hi)//2
        if equivalent(m,span,draw,center,steps=192)<prob:
            lo=m
        else:
            hi=m
    if hi>=1000000:
        raise ValueError("この探索範囲では局数不足")
    return hi


def main():
    print("仮定上の合格確率。真の最高と最低の差は0、0.5、1、1.5、2ポイント")
    spans=[.0,.005,.01,.015,.02]
    for n in (600,1500,2000,4000,6000,8000,10000,12000,16000):
        print(n,[round(100*equivalent(n,w),2) for w in spans])
    for p in (.8,.9):
        print(p,[needed(p,w) for w in spans])


if __name__=="__main__":
    main()
