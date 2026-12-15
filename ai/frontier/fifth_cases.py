"""ウェブ実装による全応手検査用の入口。勝ちとした全局を取り出す。"""
import json
from .fifth import run,validate,DIR,ROOT
from .train import low_priority


def export():
    data=[]
    for tag in ("pure","even"):
        rows,x=run(tag,1)
        doc=json.loads((ROOT/("reports/frontier-next/fifth-"+tag+".json")).read_text(encoding="utf8"))
        a,other=validate(x)
        for j,row in enumerate(rows):
            if not a[j,:2,0].any():continue
            data.append(dict(tag=tag,source=doc["source"],index=j,game=list(row[:3]),prefix=row[3].tolist(),
                             n=int(other[j,2]),answer=a[j,:2].tolist()))
    path=DIR/"verify.json"
    text=json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n"
    if not path.exists():path.write_text(text,encoding="utf8")
    if path.read_text(encoding="utf8")!=text:raise ValueError("別の問題")
    print(len(data),path)


if __name__=="__main__":
    low_priority()
    export()
