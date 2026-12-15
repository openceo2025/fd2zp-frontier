"""自己対局をGPUでまとめて回す。学習にも、ルール案の測定にも同じものを使う。"""
import time
import mmap
import os

import numpy as np
import torch

from .core import MAXL, NGL, NPL, NREC, NRULE, lib, ptr
from .net import evaluate, fast

COLS = ("job start a_first result reason final order phases plies len1 len2 len3 chess go reversi "
        "log_legal entropy decisions swings last_bad worst score v0 tension decided uid seen judged "
        "who1 keep1 took1 who2 keep2 took2").split()  # who: 変えた側（先手=1 後手=-1）、keep/took: 変えなかった場合と変えた場合の形勢（変えた側から見た値）


# 旧棋譜の末尾6列は未使用。探索回数は新しい計測のときだけ参照する。
COLS.extend("search_ac search_ag search_ar search_bc search_bg search_br".split())


class Duty:
    """調査専用。監視元から温度が高いときだけ休み時間の指定を受ける。"""
    def __init__(self):
        name=os.getenv("FRONTIER_DUTY")
        self.mem=mmap.mmap(-1,1,tagname=name) if name and os.name=="nt" else None
        self.t=time.monotonic()

    def pace(self):
        if self.mem is None:
            return
        while self.mem[0]==100:
            time.sleep(.15)
        elapsed=time.monotonic()-self.t
        if elapsed<.12:
            return
        rest=min(self.mem[0],60)
        if rest:
            time.sleep(min(.5,elapsed)*rest/(100-rest))
        self.t=time.monotonic()


class Domains:
    """手を考えている側の専門分野に限り、探索中のその種目の盤を別の重みで読む。"""
    def __init__(self,roles):
        self.roles=np.asarray(roles)
        if self.roles.shape!=(2,) or not np.isin(self.roles,[0,1,2,3]).all():
            raise ValueError("専門の指定はチェス0・囲碁1・リバーシ2・共通のみ3")
        self.calls=np.zeros((2,3,2),np.int64)

    def select(self,who,gl,active):
        modes=gl.numpy()[active,:3]
        side=who[active]
        if (np.any(side>1) or not np.all(modes.sum(1)==1) or
                not np.all((modes==0)|(modes==1))):
            raise ValueError("プレイヤーと種目が不明")
        mode=modes.argmax(1)
        net=(self.roles[side]==mode).astype(np.uint8)
        out=np.zeros_like(who)
        out[active]=net
        key=side*6+mode*2+net
        self.calls+=np.bincount(key,minlength=12).reshape(2,3,2)
        return out


class Runner:
    domains=None
    predict=staticmethod(evaluate)

    def __init__(self, games=4096, slots=2, threads=20, seed=1, cap=0):
        self.h = lib.fr_new(games, slots, threads, seed)
        self.per, self.slots = games // slots, slots
        pin = lambda shape, dt: torch.zeros(shape, dtype=dt).pin_memory()
        self.b = [dict(pl=pin((self.per, NPL), torch.int64), gl=pin((self.per, NGL), torch.float32), idx=pin((self.per, MAXL), torch.int16),
                       cnt=np.zeros(self.per, np.uint16), net=np.zeros(self.per, np.uint8), out=pin((self.per, MAXL + 1), torch.float32),
                       ev=torch.cuda.Event(), m=0, val=np.zeros(self.per, np.float32)) for _ in range(slots)]
        if cap:
            lib.fr_cap(self.h, cap)
        self.turn = 0
        self.evals = 0
        self.duty = Duty()
        if self.duty.mem is not None:
            self.shared_load = np.frombuffer(self.duty.mem, np.uint8)
            lib.fr_duty(self.h, ptr(self.shared_load))

    def __del__(self):
        lib.fr_free(self.h)

    def config(self, sims=32, m=16, cvisit=50, cscale=0.5, noise_plies=999, noise=1.0, record=0, rand_p=0.0, rand_max=12, wild=0.25, nets=(0, 0), keep=0, max_ply=0, judge=0, what=0.0, pro=0, effort=(5000, 8, 1), consult=0, focus=((0, 0, 0), (0, 0, 0))):
        """focus: 得意なルール。(A側, B側) それぞれ、チェス・囲碁・リバーシの局面で読む回数（0 なら sims のまま）"""
        a, b = sims if isinstance(sims, tuple) else (sims, sims)
        c = np.array([a, b, *nets, m, cvisit, cscale, noise_plies, noise, record, rand_p, rand_max, wild, keep, max_ply, judge, what, pro, *effort, consult, *focus[0], *focus[1]], np.float32)
        lib.fr_cfg(self.h, ptr(c))

    def jobs(self, jobs, loop=True, reset=True):
        """jobs: (ルールの配列, 番号, 開始ルール, A側が先手か) の列"""
        if reset:
            lib.fr_reset(self.h)
            for b in self.b:
                b["m"] = 0
        r = np.stack([j[0] for j in jobs]).astype(np.float32)
        if r.shape != (len(jobs),NRULE):
            raise ValueError("ルール配列の長さが不正です")
        i = np.array([j[1:] for j in jobs], np.int32).T.copy()
        lib.fr_jobs(self.h, len(jobs), ptr(r), ptr(i[0]), ptr(i[1]), ptr(i[2]), int(loop))

    def prefixes(self, lines, salts, drop):
        """同じ局面から指し直す。drop=-1 は自由、-2 は今度の手で宣言、-3 で見送り。
        0,1 なら白、黒の以後の権利を消す。"""
        if len(lines) != len(salts) or len(lines) != len(drop) or not len(lines):
            raise ValueError("比較の件数不一致")
        offsets = np.cumsum([0] + list(map(len, lines)), dtype=np.uint64)
        moves = np.concatenate(lines).astype(np.uint16)
        salts = np.ascontiguousarray(salts, np.uint64)
        drop = np.ascontiguousarray(drop, np.int32)
        fail = lib.fr_prefix(self.h, len(lines), ptr(offsets), ptr(moves), ptr(salts), ptr(drop))
        if fail:
            raise ValueError(f"再開できない棋譜 {fail}")

    def step(self, nets):
        """1回分: 前の評価を探索に返し、次の評価をGPUに投げる。評価中の対局がなければ 0"""
        self.duty.pace()
        b = self.b[self.turn]
        self.turn = (self.turn + 1) % self.slots
        if b["m"]:
            b["ev"].synchronize()
            o = b["out"].numpy()
            s = b["m"] + 1
            v = o.reshape(-1)[: self.per * s].reshape(self.per, s)
            b["val"][:] = v[:, 0]
            m = lib.fr_step(self.h, b["slot"], ptr(b["val"]), v.ctypes.data + 4, s, *self._out(b))
        else:
            b["slot"] = (self.turn - 1) % self.slots
            m = lib.fr_step(self.h, b["slot"], None, None, 0, *self._out(b))
        b["m"] = m
        if not m:
            return 0
        act = np.flatnonzero(b["cnt"])
        n = len(act)
        self.evals += n
        pl, gl, ix, who, sel = b["pl"], b["gl"], b["idx"][:, :m], b["net"], None
        if self.domains is not None:
            who=self.domains.select(who,gl,act)
        size = 1 << max(6, (n - 1).bit_length())
        if size < self.per:  # 残りの対局が少なくなったら、動いている分だけを計算する
            sel = torch.from_numpy(np.resize(act, size))
            pl, gl, ix, who = pl[sel], gl[sel], ix[sel], who[sel.numpy()]
        nb = sel is None  # 抜き出した分は一時的なメモリなので、写し終わるまで待つ
        pl, g, idx = pl.cuda(non_blocking=nb), gl.cuda(non_blocking=nb), ix.cuda(non_blocking=nb).long()
        if len(nets) == 1:
            out = self.predict(nets[0], pl, g, idx)
        else:
            out = torch.empty(len(pl), m + 1, device="cuda")
            for k, net in enumerate(nets):
                ids = np.flatnonzero(who==k)
                if len(ids):
                    # 既にCPU上にある番号を使い、GPUでのnonzeroと同期を避ける。
                    q = torch.from_numpy(np.resize(ids,1 << max(6,(len(ids)-1).bit_length()))).cuda()
                    out[q] = self.predict(net, pl[q], g[q], idx[q])
        if sel is not None:
            full = torch.zeros(self.per, m + 1, device="cuda")
            full[sel.cuda()] = out
            out = full
        b["out"].view(-1)[: self.per * (m + 1)].copy_(out.reshape(-1), non_blocking=True)
        b["ev"].record()
        return n

    def _out(self, b):
        return b["pl"].data_ptr(), b["gl"].data_ptr(), b["idx"].data_ptr(), ptr(b["cnt"]), ptr(b["net"])

    def results(self):
        out = np.empty((65536, NREC), np.float32)
        return out[: lib.fr_results(self.h, ptr(out), len(out))].copy()

    def verdicts(self, x, effort=(20000, 10, 16), play=None):
        """もうルールが変わらなくなった局面を本物のAIに見てもらい、その判定を結果の表に書き足す（config で judge=2 のとき）。
        judge=3 のときは、残りを本物のAIどうしが最後まで指す。play はその1手ごとの深さ"""
        self.duty.pace()
        e, p = (np.array(a or (0, 0, 0), np.float32) for a in (effort, play))
        v = np.zeros((1 << 18, 4), np.float32)
        if play:
            v = v[: lib.ma_playout(self.h, ptr(e), ptr(p), ptr(v), len(v))]
            x = np.concatenate([x, self.results()])
        else:
            v = v[: lib.ma_verdicts(self.h, ptr(e), ptr(v), len(v))]
        at = np.full(int(x[:, 25].max()) + 1, np.nan, np.float32)
        at[v[:, 0].astype(int)] = v[:, 1]
        j = at[x[:, 25].astype(int)]
        x[:, 27] = np.where(np.isnan(j), x[:, 3], j)  # 途中で決着した対局は、その結果のまま
        return x

    def line(self, i):
        """i 番目に終わった対局の棋譜（config で keep=1 のとき）"""
        out = np.empty(2000, np.uint16)
        return out[: lib.fr_line(self.h, i, ptr(out))].copy()

    def run_all(self, nets, log=None):
        """予約した対局を最後まで打ち、結果の表を返す"""
        res, t = [], time.time()
        idle = 0
        while idle < self.slots:
            idle = idle + 1 if self.step(nets) == 0 else 0
            if log and time.time() - t > log:
                t = time.time()
                res.append(self.results())
                print(f"  {sum(map(len, res))}局", flush=True)
        res.append(self.results())
        return np.concatenate(res)
