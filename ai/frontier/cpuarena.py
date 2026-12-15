"""共有GPUを長時間使えないときもCPUだけで外部エンジンなしの対局を進める。
GPUの半精度との混在は不可。いずれも同じC++の合法手、探索、乱数、記録を使う。
"""
import numpy as np
import torch

from .core import MAXL,NGL,NPL,lib,ptr
from .play import Runner


class CpuRunner(Runner):
    def __init__(self,size,threads,seed):
        self.h=lib.fr_new(size,1,threads,seed)
        self.per,self.slots=size,1
        self.b=[]  # GPU版の非同期フレームは使わない
        self.pl=torch.zeros((size,NPL),dtype=torch.int64)
        self.gl=torch.zeros((size,NGL),dtype=torch.float32)
        self.idx=torch.zeros((size,MAXL),dtype=torch.int16)
        self.cnt=np.zeros(size,np.uint16)
        self.net=np.zeros(size,np.uint8)
        self.values=np.zeros(size,np.float32)
        self.logits=np.zeros((size,MAXL),np.float32)
        self.evals=0

    @torch.inference_mode()
    def step(self,nets):
        m=lib.fr_step(self.h,0,ptr(self.values),ptr(self.logits),MAXL,
                      self.pl.data_ptr(),self.gl.data_ptr(),self.idx.data_ptr(),ptr(self.cnt),ptr(self.net))
        if not m:
            return 0
        num=0
        who=self.net if self.domains is None else self.domains.select(self.net,self.gl,np.flatnonzero(self.cnt))
        for k,net in enumerate(nets):
            ids=np.flatnonzero((who==k)&(self.cnt>0))
            if not len(ids):
                continue
            num+=len(ids)
            ii=torch.from_numpy(ids)
            x=net.planes(self.pl[ii]).float().to(memory_format=torch.channels_last)
            _,p,v=net.trunk(x,self.gl[ii])
            w=v[:,:3].softmax(1)
            self.values[ids]=(w[:,0]-w[:,2]).numpy()
            self.logits[ids,:m]=p.gather(1,self.idx[ii,:m].long()).numpy()
        if not num or num!=int(np.count_nonzero(self.cnt)):
            raise ValueError("CPU評価を割り当てられません")
        self.evals+=num
        return num
