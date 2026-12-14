"""専門性の検証用に、同じ世代の手本から同じ総数を無作為に選ぶ。"""
import array
import hashlib
import json
import mmap
from pathlib import Path
import struct
import numpy as np

NAMES=("chess","go","reversi","mixed")
# api.cpp/saveReplay。手本は可変長。第一～第三のgl成分が現在のルールを示す。
MODE=struct.Struct("<3f")
INDEX=24*8+2*8
COUNTER=struct.Struct("<I")
START=INDEX+64*4+5*4+3


def digest(path):
    with open(path,"rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()


def index(mm):
    pos=0
    offsets=array.array("Q")
    modes=array.array("B")
    types={(1.,0.,0.):0,(0.,1.,0.):1,(0.,0.,1.):2}
    while pos<len(mm):
        if pos+START+4>len(mm):
            raise ValueError("手本のヘッダが欠損")
        mode=types.get(MODE.unpack_from(mm,pos+INDEX))
        size=COUNTER.unpack_from(mm,pos+START)[0]
        if mode is None or size>600 or pos+START+4+size*4>len(mm):
            raise ValueError(("手本のモードか手の数が不正",pos,mode,size))
        offsets.append(pos)
        modes.append(mode)
        pos+=START+4+size*4
    offsets.append(pos)
    return np.asarray(offsets),np.asarray(modes)


def select(modes,each,seed):
    if each<3 or each%3:
        raise ValueError("手本は正の3の倍数")
    rng=np.random.default_rng(seed)
    by_mode=[]
    for m in range(3):
        ids=np.flatnonzero(modes==m)
        if len(ids)<each:
            raise ValueError(("手本不足",m,len(ids),each))
        by_mode.append(rng.choice(ids,each,replace=False))
    # 対照群には各専門群の1/3ずつ。全群の全例を同じ採取期間から抽出する。
    return [np.sort(i) for i in by_mode+[np.concatenate([i[:each//3] for i in by_mode])]]


def prepare(src,folder,each,seed):
    cfg=dict(selection="uniform1",seed=seed,each=each,book=digest(src))
    manifest=folder/"source.json"
    samples=[folder/(name+".bin") for name in NAMES]
    if manifest.exists():
        info=json.loads(manifest.read_text(encoding="utf8"))
        if cfg!=info["config"] or any(digest(path)!=sha for path,sha in zip(samples,info["sha"],strict=True)):
            raise ValueError("手本の内容が一致しません")
        return info
    folder.mkdir(exist_ok=True,parents=True)
    with open(src,"rb") as f, mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as mm:
        offsets,modes=index(mm)
        groups=select(modes,each,seed)
        for target,group in zip(samples,groups):
            tmp=target.with_suffix(".pending")
            with open(tmp,"wb") as out:
                for i in group:
                    out.write(mm[offsets[i]:offsets[i+1]])
            tmp.replace(target)
        info=dict(config=cfg,available=np.bincount(modes,minlength=3).tolist(),sha=[digest(p) for p in samples])
    if digest(src)!=cfg["book"]:
        raise ValueError("作業中に手本が変わりました")
    tmp=manifest.with_suffix(".pending")
    tmp.write_text(json.dumps(info,indent=2),encoding="utf8")
    tmp.replace(manifest)
    return info


def folder_for(root,seed):
    return Path(root)/"data"/"expertise"/("sample-"+str(seed))


if __name__=="__main__":
    root=Path(__file__).resolve().parents[1]
    seed=779313
    print(prepare(root/"data"/"book.bin",folder_for(root,seed),900_000,seed))
