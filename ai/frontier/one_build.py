"""1枚返しの検査のみ。元の枚数条件のエンジンと出力ディレクトリを分離する。"""
import hashlib

from .build import ROOT,build as compile_dll
from .even_build import source as original,encode as earlier,decode
from .window_build import once


def encode(spec):
    code=spec.get("count_test",0)
    if code in range(4,10):
        if "even_from" not in spec or (code>=6 and spec["even_from"]!=3):
            raise ValueError("1枚返しの適用手数")
        base=earlier(dict(spec,count_test=0))
        base["response"]-=100*code
        return base
    return earlier(spec)


def source():
    src=original()
    r=src["rules.hpp"].decode("utf8")
    new=(ROOT/"experiments/one.inc").read_text(encoding="utf8")
    r=once(r,"case 3:return true;", "case 3:return true;\n"+new)
    src["rules.hpp"]=r.encode("utf8")
    return src


def headers():
    data=source()
    digest=hashlib.sha256(b"".join(data.values())).hexdigest()[:20]
    root=ROOT/"data"/"one"/digest
    root.mkdir(parents=True,exist_ok=True)
    for name,raw in data.items():
        file=root/name
        if not file.exists():file.write_bytes(raw)
        if file.read_bytes()!=raw:raise ValueError("実験ソースが不一致")
    return root


def build():
    return compile_dll(headers())


def plan():
    from .design import even
    base=even()
    spec={k:base[k] for k in ("v13","wave","even3","open3")}
    for name,test in (("one",4),("mix",5)):
        for n in (3,5,9,13):
            spec[name+str(n)]=dict(base["wave"],even_from=n,count_test=test)
    for key,code in (("plus3",6),("once3",7),("onceplus3",8),("before3",9)):
        spec[key]=dict(base["wave"],even_from=3,count_test=code)
    return spec


if __name__=="__main__":
    import json
    path=ROOT/"data"/"arena"/"one.json"
    path.parent.mkdir(parents=True,exist_ok=True)
    text=json.dumps(plan(),ensure_ascii=False,indent=2)+"\n"
    if not path.exists():path.write_text(text,encoding="utf8")
    if path.read_text(encoding="utf8")!=text:raise ValueError("異なる実験計画")
    print(path)
