"""任意の調査用高速化。凍結モデルの同じ順伝播だけをCUDA Graphにする。

探索木、温度、合法手、GPUへの退避信号、専用エンジンは変更しない。
静的入力の形・バッチ数ごとに1本。マスクが変わるので gather は外で実行する。
"""
import os
from pathlib import Path
import time
import weakref

import torch
from .core import ROOT, NPL, NGL, NPOL
from .net import BITS,evaluate

DIR=ROOT/"data"/"graph"
DISABLE=DIR/"disabled"
CACHE=weakref.WeakKeyDictionary()


def raw(net,pl,gl,bits):
    # n.planes と同じビット展開。捕捉内でのCPUからのビット表転送を避ける。
    x=pl.view(torch.uint8).view(-1,NPL,8,1)
    x=((x>>bits)&1).half().to(memory_format=torch.channels_last)
    _,p,v=net.trunk(x,gl.half())
    w=v[:,:3].float().softmax(1)
    return (w[:,0]-w[:,2])[:,None],p


def unpack(z,idx):
    v,p=z
    return torch.cat([v,p.gather(1,idx).float()],1)


class Captured:
    def __init__(self,net,a,b):
        if net.training or any(p.requires_grad for p in net.parameters()):raise ValueError("対局専用")
        self.a=a.clone().contiguous()
        self.b=b.clone().contiguous()
        self.bits=BITS.to(a.device)
        self.calls=0
        self.checks=0
        self.stream=torch.cuda.Stream(device=a.device)
        current=torch.cuda.current_stream()
        self.stream.wait_stream(current)
        with torch.cuda.stream(self.stream):
            for _ in range(4):raw(net,self.a,self.b,self.bits)
        current.wait_stream(self.stream)
        self.graph=torch.cuda.CUDAGraph()
        with torch.cuda.graph(self.graph,stream=self.stream):
            self.out=raw(net,self.a,self.b,self.bits)

    def forward(self,a,b,idx):
        self.a.copy_(a)
        self.b.copy_(b)
        self.graph.replay()
        self.calls+=1
        return unpack(self.out,idx)

    def verify(self,net,a,b,idx):
        # 各種目・各種の着手数・配置が変わっても全出力が一致すること。読み取りだけ。
        expected=evaluate(net,a,b,idx)
        z=self.forward(a,b,idx)
        if not torch.equal(z,expected) or not torch.isfinite(z).all().item():
            raise ArithmeticError("通常推論とグラフの出力不一致")
        self.checks+=1
        return z


class FastReads:
    def __init__(self):
        self.disabled=False
        self.cache={}
        self.n=0

    @torch.inference_mode()
    def predict(self,net,a,b,idx):
        n=len(a)
        if not a.is_cuda or self.disabled or n not in (64,128,256,300,512,600,1024):
            return evaluate(net,a,b,idx)
        if a.shape!=(n,NPL) or b.shape!=(n,NGL) or a.dtype!=torch.long or b.dtype!=torch.float32:
            raise ValueError("入力の形")
        if n not in self.cache:
            # 起動中に外部アプリへ資源を明け渡した場合、途中の捕捉状態を再利用しない。
            if (DISABLE.exists() or torch.cuda.mem_get_info()[0] < (7<<30)
                    or torch.cuda.memory_reserved()>(2200<<20)):
                self.disabled=True
                return evaluate(net,a,b,idx)
            DIR.mkdir(parents=True,exist_ok=True)
            try:
                pack=Captured(net,a,b)
                # 出力全列を通常推論と比較。次は別盤で、静的入力を再利用できるか検査。
                allcols=torch.arange(NPOL,device=a.device)[None,:].expand(n,-1)
                pack.verify(net,a,b,allcols)
                pack.verify(net,a.flip(0),b.flip(0),allcols)
                self.cache[n]=pack
                print("graph check",n,net.cfg,"all columns x2",torch.cuda.memory_reserved()//2**20,"MiB",flush=True)
            except Exception as e:
                # 再開後は通常経路。未保存区間は従来どおり再試行。
                DISABLE.write_text(type(e).__name__+" "+str(e)[:300],encoding="utf8")
                raise
        graph=self.cache[n]
        self.n+=1
        if graph.calls<=5 or graph.calls%1024==0:
            try:return graph.verify(net,a,b,idx)
            except ArithmeticError:
                DISABLE.write_text("Inference mismatch",encoding="utf8")
                raise
        return graph.forward(a,b,idx)


def predict(net,a,b,idx):
    if net not in CACHE:CACHE[net]=FastReads()
    return CACHE[net].predict(net,a,b,idx)


def activity():
    return [[n,v.calls,v.checks] for g in CACHE.values() for n,v in g.cache.items()]


def eligible(cfg):
    # 監視のある対局専用。変更可能な学習中モデルは許可しない。
    return (os.getenv("FRONTIER_DUTY") and not cfg.get("cpu") and cfg.get("full_reads")
            and cfg.get("sims",0)>=16 and os.getenv("FRONTIER_GRAPHS","1")!="0" and not DISABLE.exists())


def bench(path):
    from .arena import prepare
    from .net import fast,load
    from .play import Duty
    if not os.getenv("FRONTIER_DUTY"):raise ValueError("GPU監視経由で起動してください")
    prepare()
    nnet=fast(load(ROOT/"models"/(path+".pt"))[0])
    duty=Duty()
    torch.manual_seed(79751)
    for n in (64,128,256,300,512,600):
        a=torch.randint(-(1<<61),1<<61,(n,NPL),device="cuda")
        b=torch.randn(n,NGL,device="cuda")
        idx=torch.randint(0,NPOL,(n,80),device="cuda")
        for fn in (evaluate,predict):
            for _ in range(5):
                duty.pace()
                fn(nnet,a,b,idx)
            torch.cuda.synchronize()
            t=time.perf_counter()
            for _ in range(50):
                duty.pace()
                fn(nnet,a,b,idx)
            torch.cuda.synchronize()
            print(n,fn.__name__,round((time.perf_counter()-t)*20,3),"ms",flush=True)
        print(activity(),flush=True)


if __name__=="__main__":
    import sys
    bench(sys.argv[1])
