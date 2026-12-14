"""フロンティアAIのニューラルネット。盤面を見て「良さそうな手」と「勝ちやすさ」を答える。
3つのルールとルール案の数値をすべて入力に持つので、ネットは1つで済む。"""
import copy

import torch
import torch.nn as nn
import torch.nn.functional as F

from .core import MAXL, NGL, NPL, NPOL

BITS = torch.arange(8, dtype=torch.uint8)


class SE(nn.Module):
    """盤面全体の様子を各チャンネルに伝える"""

    def __init__(self, c, r):
        super().__init__()
        self.a, self.b = nn.Linear(c, r), nn.Linear(r, 2 * c)

    def forward(self, x):
        w, b = self.b(F.relu(self.a(x.mean((2, 3))))).chunk(2, 1)
        return x * torch.sigmoid(w)[:, :, None, None] + b[:, :, None, None]


class Block(nn.Module):
    def __init__(self, c):
        super().__init__()
        self.c1 = nn.Conv2d(c, c, 3, padding=1, bias=False)
        self.n1 = nn.BatchNorm2d(c)
        self.c2 = nn.Conv2d(c, c, 3, padding=1, bias=False)
        self.n2 = nn.BatchNorm2d(c)
        self.se = SE(c, c // 4)

    def forward(self, x):
        return F.relu(x + self.se(self.n2(self.c2(F.relu(self.n1(self.c1(x)))))))


class Net(nn.Module):
    def __init__(self, blocks=8, c=128):
        super().__init__()
        self.cfg = dict(blocks=blocks, c=c)
        self.inp = nn.Conv2d(NPL, c, 3, padding=1, bias=False)
        self.g1, self.g2 = nn.Linear(NGL, 128), nn.Linear(128, c)
        self.n0 = nn.BatchNorm2d(c)
        self.body = nn.Sequential(*[Block(c) for _ in range(blocks)])
        self.pc, self.pn, self.po = nn.Conv2d(c, c, 1, bias=False), nn.BatchNorm2d(c), nn.Conv2d(c, 79, 1)
        self.pg = nn.Linear(c + 128, 5)  # パスとルールチェンジ
        self.vc, self.vn = nn.Conv2d(c, 32, 1, bias=False), nn.BatchNorm2d(32)
        self.v1 = nn.Linear(32 * 64 + c + 128, 192)
        self.vo = nn.Linear(192, 8)  # 勝ち・引き分け・負け、点差、残り手数、終わるルール
        self.own = nn.Conv2d(c, 3, 1)

    def planes(self, pl):
        x = pl.view(torch.uint8).view(-1, NPL, 8, 1)
        return (x >> BITS.to(pl.device)) & 1

    def trunk(self, x, g):
        gf = F.relu(self.g1(g))
        x = F.relu(self.n0(self.inp(x) + self.g2(gf)[:, :, None, None]))
        x = self.body(x)
        pool = torch.cat([x.mean((2, 3)), gf], 1)
        p = torch.cat([self.po(F.relu(self.pn(self.pc(x)))).flatten(1), self.pg(pool)], 1)
        v = self.vo(F.relu(self.v1(torch.cat([F.relu(self.vn(self.vc(x))).flatten(1), pool], 1))))
        return x, p, v

    def forward(self, pl, g):
        x, p, v = self.trunk(self.planes(pl).float(), g)
        return p, v, self.own(x)


def fuse(conv, bn):
    f = nn.utils.fusion.fuse_conv_bn_eval(conv, bn)
    return f


def fast(net,half=True):
    """評価専用の写し。GPUでは半精度、対人用のCPUでは単精度。"""
    n = copy.deepcopy(net).eval()
    for b in n.body:
        b.c1, b.n1 = fuse(b.c1, b.n1), nn.Identity()
        b.c2, b.n2 = fuse(b.c2, b.n2), nn.Identity()
    n.pc, n.pn = fuse(n.pc, n.pn), nn.Identity()
    n.vc, n.vn = fuse(n.vc, n.vn), nn.Identity()
    n = (n.half() if half else n.float()).to(memory_format=torch.channels_last)
    for p in n.parameters():
        p.requires_grad_(False)
    return n


@torch.inference_mode()
def evaluate(n, pl, g, idx):
    """(形勢, 合法手ごとの点) を1つの表で返す"""
    x = n.planes(pl).half().to(memory_format=torch.channels_last)
    _, p, v = n.trunk(x, g.half())
    w = v[:, :3].float().softmax(1)
    return torch.cat([(w[:, 0] - w[:, 2])[:, None], p.gather(1, idx).float()], 1)


def save(net, path, **meta):
    torch.save(dict(cfg=net.cfg, net=net.state_dict(), **meta), path)


def load(path, device="cuda"):
    d = torch.load(path, map_location="cpu", weights_only=False)
    n = Net(**d["cfg"])
    n.load_state_dict(d["net"])
    return n.to(device), d
