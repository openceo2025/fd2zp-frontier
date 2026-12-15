"""王の継承と切り札を、同じ席順・三つの開始で比べる。公式版は変更しない。"""
import json
import sys
import numpy as np
from .arena import STORE, V12, V13
from .core import rules
from .space import ok


def plan(name, variants):
    if not variants:
        raise ValueError("empty")
    for r in variants.values():
        rules(**r)
        assert ok(r)
        assert not (r.get("kingback") and r.get("crown"))
        assert r.get("response",0) in (0,1,2) and (not r.get("response") or r.get("spark"))
    path = STORE / f"{name}.json"
    path.parent.mkdir(exist_ok=True, parents=True)
    data = json.dumps(variants, indent=2, ensure_ascii=False)
    if path.exists() and path.read_text(encoding="utf8") != data:
        # 古い計画では予備欄の0を明示していない。計画の順番・実効値は必ず照合する。
        old=json.loads(path.read_text(encoding="utf8"))
        if list(old)!=list(variants) or any(not np.array_equal(rules(**r),rules(**old[key])) for key,r in variants.items()):
            raise ValueError(f"別の名前を使用してください {path}")
    if not path.exists():
        path.write_text(data, encoding="utf8")
    print(path,len(variants))


def rounds():
    v = dict(V13, limit2=0, crown=4)
    return dict(v13=V13, v12=V12, spare=dict(V13, limit2=0),
                fixed35=dict(v,limit2=35), free4=v, free2=dict(v,crown=2), free6=dict(v,crown=6),
                free8=dict(v,crown=8), free10=dict(v,crown=10),
                early=dict(v,hold1=10), safe=dict(v,nocheck=1),
                settle5=dict(v,hold2=5), settle11=dict(v,hold2=11), settle19=dict(v,hold2=19),
                window11=dict(v,limit2=-11), window19=dict(v,limit2=-19), window35=dict(v,limit2=-35),
                counter=dict(v,hold2=5,limit2=-23), repeat=dict(v,again=2), both=dict(v,again=1),
                reverse=dict(v,order=2), reverse9=dict(v,order=2,hold2=9),
                menu=dict(v,order=0), menu9=dict(v,order=0,hold2=9), skip=dict(v,order=4),
                skip9=dict(v,order=4,hold2=9), skip35=dict(v,order=4,limit2=-35),
                bridge=dict(v,order=3), via=dict(v,order=6,free2=1),
                tight=dict(v,safe=9), loose=dict(v,safe=3), shield=dict(v,nocheck=1,safe=8,hold2=9))


def grid():
    v=dict(V13,limit2=0)
    items={"v13":V13,"v12":V12,"single":dict(V13,changes=0)}
    for k in [6,8,10,12,14,16]:
        for h in [9,15,21,27]:
            for nc in [0,1]:
                items[f"c{k}h{h}n{nc}"]=dict(v,crown=k,hold2=h,nocheck=nc)
    return items


def wave():
    """本来の王で入れればそのまま、無理なときは盤の合計数で継承を解禁する案も比較。"""
    items = {"v13": V13, "v12": V12, "optional": dict(V13,limit2=0)}
    v = dict(V13,limit2=0)
    for k in [8, 10, 11, 12, 13, 14, -20, -21, -26, -27, -32, -33]:
        for h in [19,23,27]:
            for n in [0,1]:
                items[f"{'c' if k>0 else 't'}{abs(k)}h{h}n{n}"] = dict(v, crown=k, hold2=h, nocheck=n)
    return items


def tempo():
    """最初と2回目の解禁時期を分ける。隣り合う偶奇、同じ手数の組を残す。"""
    items = {"v13":V13, "v12":V12}
    for h in (15,19,21,23):
        for a in (0,8,9,14,15,18,19,20,21,22,23,24,25):
            for n in (0,1):
                items[f"a{a}h{h}n{n}"]=dict(V13, limit2=0, hold1=a, hold2=h, crown=12, nocheck=n)
    return items


def spark():
    """早く仕掛ける一手と温存。固定手数のほかに駒取りと反転による解禁を加える。"""
    items = {"v13":V13, "v12":V12, "wave":dict(V13,crown=13,hold2=23,limit2=0)}
    for h in (17,21,23,25):
        for a in (0, h-1, h):
            for f in (0,2,3,4):
                for b in (0,1):
                    items[f"a{a}h{h}f{f}b{b}"]=dict(V13,limit2=0,hold1=a,hold2=h,
                                                     spark=f,crown=12,heirs=b)
    return items


def compass():
    """専用AIなし・短い読みで向きの違いを先に見る。GPUの測定は別標本。"""
    items={"v13":V13,"v12":V12,"single":dict(V13,changes=0),
           "wave":dict(V13,crown=13,hold2=23,limit2=0)}
    for h in (15,19,23):
        for a,f in [(0,0),(h,0),(h-1,0),(h,3)]:
            items[f"a{a}h{h}f{f}"]=dict(V13,limit2=0,hold1=a,hold2=h,spark=f,crown=12)
    return items


def depth():
    """読みの深さ・固定後の担当・宣言時の相談を分けて比べる対照案。"""
    c=compass()
    return {k:c[k] for k in ("v13","wave","a19h19f3")}


def reply():
    """同じ盤上条件で、取りに動いた側か、取り返す側か、両方に機会を与える。"""
    items={"v13":V13,"v12":V12}
    # 最初、2回目、各色の枚数、双方安全、自然な王を免除、R入口、コミ
    seeds=[(0,23,13,0,0,5,2.5),(8,21,12,1,0,5,2.5),(15,15,12,1,0,5,2.5),
           (0,25,10,1,0,5,2.5),(11,21,11,0,1,6,2.5),(8,23,12,1,1,7,3.5),
           (0,27,12,0,1,7,1.5),(0,21,12,1,0,6,3.5)]
    for j,(a,h,k,n,b,r,c) in enumerate(seeds):
        base=dict(V13,limit2=0,hold1=a,hold2=h,crown=k,nocheck=n,heirs=b,safe=r+1,komi=c)
        items[f"r{j}"]=base
        for f in (2,4):
            for s in range(3):
                items[f"r{j}f{f}d{s}"]=dict(base,spark=f,response=s)
    return items


def openhand():
    """手数条件をなくす、または2番目の5手目だけにする。王の最低枚数による実質的封鎖も確認。"""
    items={"v13":V13,"wave":dict(V13,limit2=0,crown=13,hold2=23)}
    for k in (10,12,13,14,16,18):
        base=dict(V13,crown=k,limit2=0)
        for n in (0,1):
            for h in (0,5):
                items[f"k{k}n{n}h{h}"]=dict(base,nocheck=n,hold2=h)
        for s in (4,8):
            items[f"k{k}s{s-1}"]=dict(base,safe=s)
    return items


def crossing():
    """初回自由。早い王の継承、2回目を3手目から許す境界、コミ2目の対照。"""
    v=dict(V13,limit2=0)
    items={"v13":V13,"wave":dict(v,crown=13,hold2=23),"k13n0h5":dict(v,crown=13,hold2=5)}
    for k in (8,10,13):
        for h in (3,9,13,15,17,19,21,23):
            if (k,h)!=(13,23):
                items[f"c{k}h{h}"]=dict(v,crown=k,hold2=h)
    for h in (15,19,21):
        items[f"natural{h}"]=dict(v,crown=13,hold2=h,heirs=1)
    for h in (15,19,21,23):
        for flips in (3,4):
            items[f"reply{h}f{flips}"]=dict(v,crown=8,hold2=h,spark=flips,response=1)
    for k in (8,13):
        for h in (21,23,25):
            items[f"draw{k}h{h}"]=dict(v,crown=k,hold2=h,komi=2.)
    for h,s in ((9,5),(15,5),(15,7),(19,7),(21,7)):
        items[f"r{s-1}h{h}"]=dict(v,crown=8,hold2=h,safe=s)
    return items


def deuce():
    """王を各色3枚から継承。1手、3手、5手の交換条件と、解禁手数をそろえる案。"""
    v=dict(V13,limit2=0)
    items={"v13":V13,"wave":dict(v,crown=13,hold2=23)}
    for k in (1,2,3,4,5,6,8):
        for h in (0,3,5):
            items[f"k{k}h{h}"]=dict(v,crown=k,hold2=h)
    for h in (0,3,5):
        base=dict(v,crown=3,hold2=h)
        for c in (1.5,2.,3.,3.5):
            items[f"h{h}c{int(c*2)}"]=dict(base,komi=c)
        for a in (3,8):
            items[f"h{h}a{a}"]=dict(base,hold1=a)
        for s in (5,7):
            items[f"h{h}s{s-1}"]=dict(base,safe=s)
    items["both"]=dict(v,crown=3,hold2=3,nocheck=1)
    return items


def adjacent():
    """学習なしの着手探索で優先課題の傾向を比較する。"""
    d=deuce()
    c=crossing()
    items={k:d[k] for k in ("v13","wave","k3h3","k3h0","k3h5","h3a3","k2h3","k4h3","k8h3")}
    items.update({k:c[k] for k in ("c13h3","c8h21")})
    items["p044"]=dict(V13,hold1=12,hold2=21,limit2=0,nocheck=1,crown=13,spark=4,heirs=1)
    return items


def plain():
    """枚数の但し書きをなくし、宣言できる手数で調整する。"""
    d=deuce()
    a=adjacent()
    items={k:d[k] for k in ("v13","wave","k1h3","k2h3","k3h3")}
    items["p044"]=a["p044"]
    for m in range(2,22):
        items[f"a{m}"]=dict(d["k1h3"],hold1=m)
    for m in (3,4,7,8,11,12,15,16):
        items[f"both{m}"]=dict(items[f"a{m}"],nocheck=1)
    for h in (0,5,7,9,11,13):
        items[f"same3h{h}"]=dict(items["a3"],hold2=h)
    for m in (3,5,7,9,11,13,15):
        items[f"k3a{m}"]=dict(d["k3h3"],hold1=m)
    items["k2a3"]=dict(d["k2h3"],hold1=3)
    return items


def academy():
    """小さい枚数で継承する設定を、2系統で追加学習する。"""
    import random
    g=random.Random(719238)
    d=deuce()
    p=plain()
    c=crossing()
    focus=[d[k] for k in ("v13","wave","k1h3","k2h3","k3h3","k3h0","k3h5","k8h3","h3a3")]
    focus.extend(p[k] for k in ("a3","a5","a8","a9","a12","a15","p044"))
    items={f"deuce-{k}":v for k,v in d.items()}
    items.update({f"plain-{k}":v for k,v in p.items()})
    for i in range(48):
        items[f"focus-{i}"]=focus[i%len(focus)]
    for i in range(16):
        items[f"cross-{i}"]=g.choice(list(c.values()))
    for i in range(32):
        items[f"vary-{i}"]=dict(V13,limit2=0,hold1=g.choice([0,2,3,4,5,7,8,9,10,11,12,13,15,16,17,20]),
                                   hold2=g.choice([0,3,3,3,5,7,9,11,15]),crown=g.choice([1,1,2,3,3,4,5,6,8]),
                                   nocheck=g.choice([0,0,0,1]),safe=g.choice([5,6,6,6,7]),
                                   komi=g.choice([1.5,2.,2.5,2.5,2.5,3.,3.5]))
    return items


def college():
    # 再学習の分布。対局試験とは種も記録も分ける。
    import random
    items=school()
    r=random.Random(156128)
    for rule in items.values():
        if rule.get("spark"):
            rule["response"]=r.choice((0,0,1,1,2))
    items.update({"reply-"+key:value for key,value in reply().items()})
    return items


def school():
    """次の学習用。比較用の局数とは別。初期手数、必要枚数、反転条件にばらつきを持たせる。"""
    import random
    g=random.Random(3561)
    items={"v13":V13, "v12":V12}
    for i in range(144):
        h=g.choice([9,13,15,17,19,21,23,23,25,27])
        a=g.choice([0,0,10,15,17,18,19,20,21,h-1,h])
        items[f"train{i}"]=dict(V13,limit2=0,hold1=a,hold2=h,spark=g.choice([0,0,0,2,2,3,3,4]),
                                 crown=g.choice([6,8,9,10,11,12,13,14]),heirs=g.choice([0,0,1]),
                                 nocheck=g.randint(0,1),safe=g.choice([4,5,6,6,6,7,8]),
                                 komi=g.choice([.5,1.5,2.5,2.5,2.5,3.5,4.5,5.5]))
    return items


def window():
    """β1の最初の1手に対する例外だけを比較。"""
    b=dict(V13,limit2=0,hold2=23,crown=13)
    return dict(v13=V13,wave=b,**{k:dict(b,counter=j) for j,k in enumerate(("r","j","a","u"),1)})


def windows():
    """前の候補と早い切り返しを同じ種で実測する。"""
    initial=window()
    table=crossing()
    out=initial.copy()
    for name in ("c8h21","c10h21","draw13h25"):
        out[name]=table[name]
        for k in ("r","j","a","u"):
            out[f"{name}-{k}"]=dict(table[name],counter=initial[k]["counter"])
    for k in ("r","j","a"):
        out["c13h9-"+k]=dict(table["c13h9"],counter=initial[k]["counter"])
    return out


def even():
    """主比較はβ1対E3。自分の手の後の駒数、手数、枚数条件の違いも測る。"""
    t=crossing()
    base=t["wave"]
    out=dict(v13=V13,wave=base,k3h3=deuce()["k3h3"])
    for n in (1,3,5,9,13):
        out[f"even{n}"]=dict(base,even_from=n)
    for j,name in enumerate(("after3","lead3","open3"),1):
        out[name]=dict(base,even_from=3,count_test=j)
    out["strict5"]=dict(base,even_from=5,count_test=1)
    for key in ("c8h21","c10h21","draw13h25"):
        out[key]=t[key]
        out[key+"e"]=dict(t[key],even_from=3)
    return out


def main():
    name = sys.argv[1]
    plans=(rounds,grid,wave,tempo,spark,school,compass,depth,reply,college,openhand,crossing,deuce,
           adjacent,plain,academy,window,windows,even)
    plan(name, {fn.__name__:fn for fn in plans}[name]())


if __name__ == "__main__":
    main()
