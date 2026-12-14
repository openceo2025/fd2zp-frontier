"""AIを育てる。

ルールチェンジが残っている間の指し方は、自己対局をくり返して覚える。
もう変わらなくなった局面は普通のチェス・囲碁・リバーシなので、本物のAI（Fairy-Stockfish・KataGo・Edax）が
勝敗を判定し、手本も示す。

  python -m frontier.train --hours 3            つづきから
  止めるとき: ai/models/stop という空のファイルを作る（次の区切りで保存して終わる）
"""
import argparse, copy, ctypes, json, queue, random, threading, time

import numpy as np
import torch
import torch.nn.functional as F

from .core import MAXL, MODES, NGL, NPL, NTGT, ROOT, guard, lib, ptr, rules
from .net import Net, fast, load, save
from .play import Duty, Runner
from .space import training_rules

DIR = ROOT / "models"
STOP = DIR / "stop"
LESSONS = ROOT / "data" / "lessons"
KEEPS = [ROOT / "data" / f"{k}.bin" for k in ("games", "book")]  # 止めたときの学習データ（自己対局、手本）


def check_stop():
    """止める合図（ai/models/stop）があれば、ここで終わる。採点のように、区切りで保存するものがないときに使う"""
    if STOP.exists():
        raise SystemExit("止める合図があったので、ここで終わります")


def low_priority():
    """ほかの作業のじゃまをしないよう、優先度を下げる"""
    k = ctypes.windll.kernel32
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x4000)


class Batches:
    """学習データを別スレッドで用意しておく。自己対局のデータに、本物のAIの手本を share の割合で混ぜる"""

    def __init__(self, own, book, size, share):
        self.own, self.book, self.B, self.share, self.n = own, book, size, share, 0
        pin = lambda shape, dt: torch.zeros(shape, dtype=dt).pin_memory()
        self.b = [dict(pl=pin((size, NPL), torch.int64), gl=pin((size, NGL), torch.float32), idx=pin((size, MAXL), torch.int32),
                       pr=pin((size, MAXL), torch.float32), t=pin((size, NTGT), torch.float32), own=pin((size, 2), torch.int64)) for _ in range(4)]

    def fill(self, b, recent):
        self.n += 1
        k = int(self.B * self.share) if lib.fr_size(self.own) else self.B
        m = 0
        for h, a, n, rec in ((self.own, 0, self.B - k, recent), (self.book, self.B - k, k, 0)):
            if n:
                m = max(m, lib.fr_sample(h, n, self.n, int(rec), *(b[x][a:].data_ptr() for x in ("pl", "gl", "idx", "pr", "t", "own"))))
        return m

    def run(self, steps, recent=0):
        free, full = queue.Queue(), queue.Queue()
        for b in self.b:
            free.put(b)

        def work():
            for _ in range(steps):
                b = free.get()
                full.put((b, self.fill(b, recent)))

        th = threading.Thread(target=work, daemon=True)
        th.start()
        for _ in range(steps):
            b, m = full.get()
            yield {k: (v[:, :m] if k in ("idx", "pr") else v).cuda(non_blocking=True) for k, v in b.items()}
            torch.cuda.current_stream().synchronize()
            free.put(b)
        th.join()


def losses(net, b):
    p, v, own = net(b["pl"], b["gl"])
    v, own, t = v.float(), own.float(), b["t"]
    ok = b["idx"] >= 0
    lg = p.float().gather(1, b["idx"].clamp(min=0).long()).masked_fill(~ok, -1e9)
    pr = b["pr"] / b["pr"].sum(1, keepdim=True).clamp(min=1e-6)
    lp = F.log_softmax(lg, 1).masked_fill(~ok, 0)
    pol = -(pr * lp).sum(1).mean()
    ent = -(pr * pr.clamp(min=1e-9).log()).sum(1).mean()
    z, d = t[:, 1], t[:, 6]
    wdl = torch.stack([(1 - d + z) / 2, d, (1 - d - z) / 2], 1).clamp(min=0)  # 勝ち・引き分け・負けの見込み
    win = -(wdl * F.log_softmax(v[:, :3], 1)).sum(1).mean()
    w = v[:, :3].softmax(1)
    val = F.mse_loss(w[:, 0] - w[:, 2], t[:, 0])
    pick = lambda x, m: (x * m).sum() / m.sum().clamp(min=1)
    score = pick(F.smooth_l1_loss(v[:, 3], t[:, 2], reduction="none"), t[:, 4] > 0)
    left = pick(F.smooth_l1_loss(v[:, 4], t[:, 3], reduction="none"), t[:, 3] >= 0)
    fin = F.cross_entropy(v[:, 5:8], t[:, 5].long())
    bits = torch.arange(64, device=p.device)
    mine, his = ((b["own"][:, i, None] >> bits) & 1 for i in (0, 1))
    area = pick(F.cross_entropy(own.flatten(2), 2 - 2 * mine - his, reduction="none").mean(1), t[:, 4] == 1)
    total = pol + win + 0.7 * val + 0.3 * score + 0.1 * left + 0.15 * fin + 0.4 * area
    return total, torch.stack([pol - ent, win, val, area, fin])


class Trainer:
    def __init__(self, net, own, book, batch=1024, share=0.3):
        self.net = net.cuda().to(memory_format=torch.channels_last)
        self.ema = copy.deepcopy(self.net).eval()
        decay = [p for p in net.parameters() if p.ndim > 1]
        rest = [p for p in net.parameters() if p.ndim <= 1]
        self.opt = torch.optim.AdamW([dict(params=decay, weight_decay=0.02), dict(params=rest, weight_decay=0)], lr=1e-3, fused=True)
        self.data = Batches(own, book, batch, share)
        self.steps = 0
        self.duty = Duty()

    def train(self, steps, lr, recent=0):
        for g in self.opt.param_groups:
            g["lr"] = lr
        self.net.train()
        log = []
        pe, pn = list(self.ema.parameters()), list(self.net.parameters())
        for b in self.data.run(steps, recent):
            self.duty.pace()
            with torch.autocast("cuda", torch.bfloat16):
                l, parts = losses(self.net, b)
            self.opt.zero_grad(set_to_none=True)
            l.backward()
            torch.nn.utils.clip_grad_norm_(pn, 5.0)
            self.opt.step()
            self.steps += 1
            log.append(parts.detach())
            with torch.no_grad():
                torch._foreach_lerp_(pe, pn, max(0.002, 1 / (self.steps + 1)))
                for a, c in zip(self.ema.buffers(), self.net.buffers()):
                    a.copy_(c)
        return torch.stack(log)[-100:].mean(0).tolist()


def versus(net, games=128, sims=32, effort=(1000, 6, 1)):
    """本物のAIを相手に、単体ゲームで何割勝てるか。effort は相手が1手に考える量（チェスの局面数、リバーシの手数、囲碁の局面数）"""
    r = Runner(games * 3, 1, 20, seed=7)
    r.config(sims=sims, noise_plies=0, rand_p=1, rand_max=10, pro=1, effort=effort)  # 序盤をばらけさせないと、1つの展開の得手不得手で数字が大きくぶれる
    r.jobs([(rules(changes=0), m, m, i % 2) for i in range(games) for m in range(3)], loop=False)
    x = r.run_all([net])
    a = np.where(x[:, 2] > 0, x[:, 3], -x[:, 3]) / 2 + 0.5
    return {MODES[m]: round(float(a[x[:, 0] == m].mean()), 3) for m in range(3)}


class Loop:
    """自己対局 → 本物のAIの判定と手本 → 学習、をくり返す。判定と手本づくりは学習と同時に進める"""

    def __init__(self, run, seed, sims=32, reuse=4, cap=4_000_000, init="", shape=(8, 128), share=0.35):
        self.out = DIR / run
        self.out.mkdir(parents=True, exist_ok=True)
        self.r = Runner(4096, 2, 20, seed, cap=cap)
        self.reuse, self.cap, self.seed = reuse, cap, seed
        self.box = [lib.fr_new(8, 1, 1, 1) for _ in range(2)]  # できたてのデータの置き場（自己対局、手本）
        for h in self.box:
            lib.fr_cap(h, 2_000_000)
        lib.ma_book(self.r.h, self.box[1])
        self.book = lib.fr_new(8, 1, 6, 1)
        lib.fr_cap(self.book, 6_000_000)
        old = [(self.r.h, KEEPS[0]), (self.book, KEEPS[1])] if KEEPS[0].exists() else [(self.book, p) for p in sorted(LESSONS.glob("*.bin"))]
        print("前のデータ", [lib.fr_load(h, str(p).encode("cp932")) for h, p in old], flush=True)
        src = next((p for p in (self.out / "latest.pt", DIR / init / "latest.pt") if p.exists()), None)
        self.meta = dict(seconds=0.0, samples=0, games=0)
        net = Net(*shape)
        if src:
            net, d = load(src)
            self.meta.update({k: d[k] for k in self.meta if k in d})
        self.new = not src
        self.tr = Trainer(net, self.r.h, self.book, share=share)
        if src:
            self.tr.steps = 1000
        self.f = fast(self.tr.ema)
        self.sims, self.fresh, self.late, self.total = sims, True, 0, lib.fr_total(self.r.h)
        self.ask, self.told, self.busy = threading.Event(), threading.Event(), threading.Event()
        threading.Thread(target=self.tutor, daemon=True).start()
        self.log = open(self.out / "log.jsonl", "a", encoding="utf-8")

    def note(self, **kw):
        self.log.write(json.dumps(kw, ensure_ascii=False) + chr(10))
        self.log.flush()
        print(kw, flush=True)

    def save(self, *names):
        for n in ("latest", *names):
            save(self.tr.ema, self.out / f"{n}.pt", **self.meta)

    def close(self):
        """続きから再開できるように、学習データごと保存する"""
        self.save()
        print("データを保存", [lib.fr_save(h, str(p).encode("cp932")) for h, p in zip((self.r.h, self.book), KEEPS)], flush=True)

    def tutor(self):
        """本物のAIの係。頼まれたら決着待ちの対局に判定を付け、それ以外の時間は手本を作り続ける（CPUの空きだけを使う）"""
        e, p = np.array([20000, 10, 16], np.float32), np.array([2000, 6, 1, 0.75, 0.03, 0.1], np.float32)
        while True:
            self.busy.wait()
            self.seed += 1
            if self.ask.is_set():
                lib.ma_settle(self.r.h, *self.box, ptr(e))
                self.ask.clear()
                self.told.set()
            elif self.seed % 3 == 0 or not lib.ma_study(self.r.h, self.box[1], 400, ptr(p), self.seed):
                lib.ma_teach(self.box[1], (0, 2, 2, 0, 2, 1)[self.seed // 3 % 6], 400, ptr(p), self.seed)

    def cycle(self, jobs, lr, secs=45):
        """jobs の対局を secs 秒進め、学習する。戻り値は終わった対局の記録と、学習の誤差"""
        r, t = self.r, time.time()
        self.busy.set()
        r.config(sims=self.sims, record=1, rand_p=0.2, judge=1, what=0.1, consult=3, effort=(2000, 6, 1))
        r.jobs(jobs, reset=self.fresh)
        self.fresh = False
        e = r.evals
        while time.time() - t < secs:
            for _ in range(20):
                r.step([self.f])
        self.speed = round((r.evals - e) / secs)
        self.told.clear()
        self.ask.set()
        l = None
        if self.late:
            l = self.tr.train(int(self.late * self.reuse / 1024 / (1 - self.tr.data.share)), lr, recent=min(self.cap, 600_000 + self.meta["samples"] * 0.5))
            self.f = fast(self.tr.ema)
        self.told.wait()
        lib.fr_move(r.h, self.box[0])
        self.lessons = lib.fr_move(self.book, self.box[1])
        n = lib.fr_total(r.h)
        self.late, self.total = n - self.total, n  # 今回増えた自己対局の局面
        x = r.results()
        self.meta["samples"] += self.late
        self.meta["games"] += len(x)
        self.meta["seconds"] += time.time() - t
        return x, l


def study(lp, epochs, lr=1e-3, batch=1024):
    """最初だけ: 貯めておいた手本から基本を学ぶ"""
    n = int(lib.fr_size(lp.book) * epochs / batch)
    for i in range(10):
        l = lp.tr.train(n // 10, lr * min(1, 1.1 - i / 10))
        print("  手本の学習", i + 1, [round(x, 3) for x in l], flush=True)
    lp.f = fast(lp.tr.ema)
    lp.save("study")
    lp.note(step="study", steps=n, loss=l)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--hours", type=float, default=1)
    a.add_argument("--study", type=float, default=0, help="貯めておいた手本を、最初に何周学ぶか")
    a.add_argument("--run", default="main")
    a.add_argument("--init", default="", help="ほかの実行の名前。そのネットから始める")
    a.add_argument("--sims", type=int, default=32)
    a.add_argument("--lr", type=float, default=4e-4)
    a.add_argument("--share", type=float, default=0.35, help="学習データに混ぜる、本物のAIの手本の割合")
    o = a.parse_args()
    low_priority()
    torch.backends.cudnn.benchmark = True
    STOP.unlink(missing_ok=True)
    t0, seed = time.time(), int(time.time())
    lp = Loop(o.run, seed, o.sims, init=o.init, share=o.share)
    if o.study:
        study(lp, o.study)
    rng, it, last, stats = random.Random(seed), 0, time.time(), []
    while True:
        done = (time.time() - t0) / 3600 / max(o.hours, 1e-9)
        if done >= 1 or STOP.exists():
            break
        it += 1
        js = [(ru, k, i % 3, i // 3 % 2) for i in range(6144) for k, ru in [training_rules(rng)]]
        lr = o.lr * (1 if done < 0.6 else max(0.1, 1 - (done - 0.6) / 0.4 * 0.95))
        t = time.time()
        x, l = lp.cycle(js, lr)
        stats.append(x)
        if it % 5 == 0 and l:
            x = np.concatenate(stats)
            stats = []
            v = [x[(x[:, 0] == k) & (x[:, 1] == m)] for k in (0, 2) for m in range(3)]
            col = lambda i, f=1.0, c=0.0: [round(float(q[:, i].mean() * f + c), 2) if len(q) else 0 for q in v]
            lp.note(it=it, hours=round(lp.meta["seconds"] / 3600, 2), samples=lp.late, lessons=lp.lessons, games=len(x), lr=round(lr, 6),
                    secs=round(time.time() - t), speed=lp.speed, loss=[round(q, 3) for q in l], first=col(3, 0.5, 0.5), plies=col(8), phases=col(7))
        if time.time() - last > 1200:
            last = time.time()
            lp.save(f"s{lp.meta['seconds'] / 3600:05.2f}")
            lp.note(versus=versus(lp.f), hours=round(lp.meta["seconds"] / 3600, 2))
    lp.close()


if __name__ == "__main__":
    guard(main)
