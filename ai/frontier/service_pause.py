"""30万局の探索を GPU 単位で明け渡すための一時保存。採点に使うのは arena の完成品だけ。

追加の DLL は停止した探索の出し入れ専用。重み・ゲームエンジン・対局条件・
推論バッチ・評価順を変えない。学習、一般の arena、単独での実行には用いない。
"""
import ctypes as ct
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

import numpy as np

from . import arena, service_plan as plan
from .build import VS
from .core import REPLY, lib, ptr, guard
from .play import Runner
from .sharing import offer_at_checkpoint

SRC=plan.ROOT/"proof"/"service_pause.cpp"
STORE=plan.BASE/"inflight"
P=ct.c_void_p


@lru_cache(maxsize=1)
def codec():
    """本体の MSVC/MD 設定と同一のもの。元の DLL は読み取りだけ。"""
    if not REPLY or os.name!="nt" or ct.sizeof(P)!=8:
        raise RuntimeError("Windows 64bit の王手応答試験専用です")
    engine=Path(lib._name)
    folder=engine.parent
    code=hashlib.sha256(SRC.read_bytes()+engine.read_bytes())
    for p in sorted(folder.glob("*.?pp")):
        code.update(p.read_bytes())
    key=code.hexdigest()
    build=folder/"proof"
    build.mkdir(exist_ok=True)
    out=build/("search-"+key[:16]+".dll")
    if not out.exists():
        bat=VS/"Auxiliary"/"Build"/"vcvars64.bat"
        tmp=out.with_name(out.stem+"-tmp.dll")
        cmd=(f'"{bat}" >nul && cl /nologo /std:c++20 /O2 /Ob3 /fp:fast /EHsc /MD /utf-8 /arch:AVX2 /wd4200 '
             f'/LD /I"{folder}" "{SRC}" /Fe:"{tmp}" /Fo:"{tmp.with_suffix(".obj")}"')
        q=subprocess.run(f'cmd /s /c "{cmd}"',capture_output=True,cwd=build,creationflags=subprocess.CREATE_NO_WINDOW)
        if q.returncode:
            raise RuntimeError((q.stdout+q.stderr).decode("cp932",errors="replace"))
        tmp.replace(out)
    dll=ct.CDLL(str(out))
    dll.pause_export.argtypes=[P,ct.POINTER(P)]
    dll.pause_import.argtypes=[P,P,ct.c_int]
    return dll,key


def pack(h):
    p=P()
    size=codec()[0].pause_export(h,ct.byref(p))
    if not 0<size<512*1024*1024 or not p.value:
        raise ValueError(("探索保存の検査",size))
    return np.ctypeslib.as_array(ct.cast(p,ct.POINTER(ct.c_uint8)),shape=(size,)).copy()


def unpack(h,a):
    if a.dtype!=np.uint8 or a.ndim!=1 or not a.flags.c_contiguous or not 0<a.size<512*1024*1024:
        raise ValueError("探索保存の型")
    r=codec()[0].pause_import(h,ptr(a),a.size)
    if r:
        raise ValueError(("探索再開の検査",r))


def teacher_count():
    calls=np.zeros(2,np.uint64)
    lib.ma_count(ptr(calls))
    return calls


def checksum(data):
    digest=hashlib.sha256()
    for key,a in sorted(data.items()):
        digest.update(repr((key,a.dtype.str,a.shape)).encode())
        digest.update(memoryview(a).cast("B"))
    return digest.hexdigest()


def arrays(r):
    if r.domains is not None:
        yield "routing",r.domains.calls
    for i,b in enumerate(r.b):
        for k in ("cnt","net","pl","gl","idx","out"):
            a=b[k]
            yield str(i)+k,a if isinstance(a,np.ndarray) else a.numpy()


class Checkpoint:
    """最後に保存できた評価バッチが一つあればよい。退避は保存を待たない。"""
    def __init__(self,path,cfg,offset,interval=8):
        self.path=path
        self.offset=offset
        self.key=hashlib.sha256(json.dumps([cfg,offset],ensure_ascii=True).encode()).hexdigest()
        self.codec=codec()[1]
        self.initial=teacher_count()
        self.past=np.zeros(2,np.uint64)
        self.elapsed=0
        self.round=0
        self.steps=0
        self.interval=interval
        self.saved=time.monotonic()
        self.entered=self.saved
        self.logged=self.saved
        self.done=False

    def save(self,r,done):
        for b in r.b:
            if b["m"]:
                b["ev"].synchronize()
        calls=self.past+(teacher_count()-self.initial)
        if calls[1]:
            raise ValueError("専用エンジンの異常は保存しません")
        info=dict(key=self.key,codec=self.codec,offset=self.offset,steps=self.steps,turn=r.turn,
                  evals=r.evals,round=self.round,seconds=self.elapsed+time.monotonic()-self.entered,
                  widths=[b["m"] for b in r.b],done=done)
        data=dict(info=np.array(json.dumps(info)),tree=pack(r.h),calls=calls,**dict(arrays(r)))
        tmp=self.path.with_suffix(".tmp")
        self.path.parent.mkdir(exist_ok=True,parents=True)
        with tmp.open("wb") as f:
            np.savez(f,digest=checksum(data),**data)
        tmp.replace(self.path)
        self.saved=time.monotonic()
        self.done=done
        offer_at_checkpoint()

    def resume(self,r):
        if not self.path.exists():
            return
        with np.load(self.path,allow_pickle=False) as f:
            info=json.loads(str(f["info"]))
            if info["key"]!=self.key:
                return
            if info["codec"]!=self.codec:
                raise ValueError("保存時と異なる探索用ライブラリです")
            data={k:f[k] for k in f.files if k!="digest"}
            if str(f["digest"])!=checksum(data):
                raise ValueError("探索保存の破損")
        if data["calls"].shape!=(2,) or data["calls"].dtype!=np.uint64 or data["calls"][1]:
            raise ValueError("専用エンジンの集計")
        self.past=data["calls"]
        self.steps=info["steps"]
        self.round=info["round"]+1
        self.elapsed=info["seconds"]
        self.done=info["done"]
        r.turn=info["turn"]
        r.evals=info["evals"]
        widths=info["widths"]
        if (type(r.turn)!=int or r.turn!=self.steps%2 or len(widths)!=r.slots or
                self.done!=bool(not any(widths)) or not r.evals):
            raise ValueError("探索の途中状態")
        for k,a in arrays(r):
            if a.dtype!=data[k].dtype or a.shape!=data[k].shape:
                raise ValueError("推論バッファ "+k)
            a[:]=data[k]
        for i,b in enumerate(r.b):
            b["m"]=widths[i]
            b["slot"]=i
            if b["m"]!=int(b["cnt"].max()) or b["m"]>=b["out"].shape[1]:
                raise ValueError("次の推論の幅")
            if b["m"]:
                b["ev"].record()
        unpack(r.h,data["tree"])
        # 復元した構造を再び保存形式にして、各探索木・局面・乱数と記録の一致を確認。
        if not np.array_equal(pack(r.h),data["tree"]):
            raise ValueError("再開と再保存が不一致")
        print(time.strftime("%F %T"),"restore search",self.key[:10],"offset",self.offset,
              "round",self.round,"steps",self.steps,"evals",r.evals,"late" if self.done else "active",flush=True)
        self.saved=time.monotonic()

    def runner(self,base=Runner):
        state=self
        class SavedRunner(base):
            def run_all(self,nets,log=None):
                state.resume(self)
                # 結果は全局の探索を終えたときだけ取り出し、途中は C++ の対局順に保持する。
                if state.done:
                    return self.results()
                return super().run_all(nets,log=None)

            def step(self,nets):
                n=super().step(nets)
                state.steps+=1
                if state.steps>=2 and not state.done:
                    # 一方だけが空になった回は、次の空チェックまで保存を延期する。
                    now=time.monotonic()
                    done=not any(b["m"] for b in self.b)
                    if done or (n and now-state.saved>=state.interval):
                        state.save(self,done)
                    if now-state.logged>=60:
                        print(time.strftime("%F %T"),"search",state.key[:10],"steps",state.steps,
                              "evals",self.evals,"active",n,flush=True)
                        state.logged=now
                return n
        return SavedRunner


def with_saved_search(path,run):
    def wrapped(nets,cfg,offset=0):
        state=Checkpoint(path,cfg,offset)
        if arena.Runner is not Runner:
            raise ValueError("対局側に別の変更があります")
        try:
            arena.Runner=state.runner()
            result=run(nets,cfg,offset)
        finally:
            arena.Runner=Runner
        if not state.done:
            raise ValueError("途中で探索が終わりました")
        result["calls"]+=state.past
        if state.round:
            print(time.strftime("%F %T"),"restored piece finished",state.key[:10],"restores",state.round,
                  "search_seconds_previous",round(state.elapsed,1),flush=True)
        return result
    return wrapped


def gpu_control():
    """一度だけ。専用エンジンのキャッシュ・並列順と独立にGPUで全手順を照合する。"""
    import torch
    weight=plan.ROOT/"models"/(plan.ALL[0]+".pt")
    stamp=STORE/"control.json"
    key=dict(codec=codec()[1],runner=plan.sha(Path(__file__)),net=plan.sha(weight),
             protocol=plan.sha(plan.REPORT/"protocol.json"))
    if stamp.exists() and plan.read(stamp)["build"]==key:
        return
    print("Checking saved search on GPU outside the 300000 games",flush=True)
    arena.prepare()
    nets=[arena.fast(arena.load(weight,"cuda")[0])]
    cfg=dict(rules={k:v for k,v in plan.variants().items() if k in (plan.CHECK,plan.BASELINE)},
             n=32,seed=296720413,sims=3,noise_plies=16,noise=1,consult=0,pro=None,focus=[[0]*3,[0]*3],
             full_reads=True,paired_variants=True,features=arena.FEATURES)
    STORE.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=STORE) as directory:
        path=Path(directory)/"control.npz"
        class BreakHere(Exception):
            pass
        state=Checkpoint(path,cfg,192,interval=0)
        class Interrupted(state.runner()):
            def step(self,nets):
                # 1回分の保存で止める。再開は新規に初期化し直した Runner で行う。
                if state.steps==227:
                    raise BreakHere()
                state.interval=0 if state.steps==226 else float("inf")
                return super().step(nets)
        threads=os.environ["FRONTIER_THREADS"]
        os.environ["FRONTIER_THREADS"]="1"
        try:
            reference=arena.run(nets,cfg,192)
            arena.Runner=Interrupted
            try:
                arena.run(nets,cfg,192)
            except BreakHere:
                pass
            else:
                raise RuntimeError("中断の確認ができません")
            finally:
                arena.Runner=Runner
            if not path.is_file() or state.done:
                raise ValueError("探索途中の保存がありません")
            restored=with_saved_search(path,arena.run)(nets,cfg,192)
            for k in reference:
                np.testing.assert_array_equal(reference[k],restored[k],err_msg=k)
        finally:
            os.environ["FRONTIER_THREADS"]=threads
        record=dict(build=key,games=len(reference["x"]),moves=len(reference["moves"]),
                    steps=state.steps,evals=reference["evals"],digest=checksum({k:np.asarray(v)
                     for k,v in reference.items()}))
        plan.write(stamp,record)
        print("GPU control OK",record["games"],"games",record["moves"],"moves",record["evals"],"evals",flush=True)


def main(args):
    stage=next((s for s in plan.STAGES if args==s.args()),None)
    if stage is None or os.environ.get("FRONTIER_NEIGHBORS")!="1" or not os.environ.get("FRONTIER_DUTY"):
        raise ValueError("監視付きの対局表でだけ再開します")
    gpu_control()
    original=arena.run
    try:
        arena.run=with_saved_search(STORE/(stage.name+".npz"),original)
        guard(arena.main)
    finally:
        arena.run=original
