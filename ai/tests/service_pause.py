"""CUDA・実験データ・本番の専用エンジンを使わず、同じ対局 DLL の中断を検証。"""
from contextlib import ExitStack,redirect_stdout
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.update(FRONTIER_REPLY="1",CUDA_VISIBLE_DEVICES="-1",FRONTIER_THREADS="1")
for name in ("FRONTIER_DUTY","FRONTIER_ERROR","FRONTIER_OFFER_AT"):
    os.environ.pop(name,None)
import numpy as np
import torch
from frontier import arena,graph_reads,service_pause as pause, service_plan as plan
from frontier.play import Runner
from frontier.core import lib,rules


class Break(Exception):
    pass


class Event:
    def synchronize(self):pass
    def record(self):pass


def fake(net,pl,g,ix):
    """入出力の並び・手番・盤面・AIの振分けが違えば異なる、CPU上の固定評価。"""
    v=((pl[:,0]^pl[:,1])%251).float()/128-1
    p=((ix*7+net+pl[:,0:1])%29).float()*.13
    return torch.cat([v[:,None],p],1)


def local(factory):
    def cpu(*args,**kwargs):
        kwargs.pop("device",None)
        return factory(*args,**kwargs)
    return cpu


def setup(sims,domains=False,matrix=False):
    pool=plan.variants()
    a={k:pool[k] for k in (plan.CHECK,plan.BASELINE)}
    cfg=dict(rules=a,n=32,seed=728452,sims=sims,consult=0,noise_plies=16,noise=1,features=arena.FEATURES,
        focus=[[0]*3,[0]*3],pro=None,full_reads=True,paired_variants=True)
    if domains:cfg["domains"]=[0,1]
    if matrix:cfg["matrix"]=[[1,4],[3,0]]
    return cfg


def interrupted(path,nets,cfg,offset,at):
    save=pause.Checkpoint.save
    def commit(state,r,done):
        if done or state.steps==at:
            save(state,r,done)
            if state.steps==at or done and at==-1:
                raise Break()
    with patch.object(pause.Checkpoint,"save",commit):
        init=pause.Checkpoint.__init__
        def eager(self,*args):
            init(self,*args,interval=0)
        with patch.object(pause.Checkpoint,"__init__",eager):
            return pause.with_saved_search(path,arena.run)(nets,cfg,offset)


class Search(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(1)
        stack=ExitStack()
        self.addCleanup(stack.close)
        for name,func in (("cuda",lambda x,*a,**kw:x),("pin_memory",lambda x:x)):
            stack.enter_context(patch.object(torch.Tensor,name,func))
        for name in ("empty","zeros"):
            stack.enter_context(patch.object(torch,name,local(getattr(torch,name))))
        stack.enter_context(patch.object(torch.cuda,"Event",Event))
        stack.enter_context(patch.object(Runner,"predict",staticmethod(fake)))
        stack.enter_context(patch.object(graph_reads,"eligible",lambda cfg:False))
        self.path=Path(stack.enter_context(tempfile.TemporaryDirectory()))/"test.npz"

    def compare(self,cfg,nets,offset):
        original=arena.run(nets,cfg,offset)
        for at in (2,7,30,157,-1):
            with self.assertRaises(Break):
                interrupted(self.path,nets,cfg,offset,at)
            with np.load(self.path,allow_pickle=False) as a:
                info=json.loads(str(a["info"]))
                self.assertEqual(info["done"],at==-1)
        actual=pause.with_saved_search(self.path,arena.run)(nets,cfg,offset)
        for k in original:
            np.testing.assert_array_equal(actual[k],original[k],err_msg=k)
        self.assertIs(arena.Runner,Runner)

    def test_domains(self):
        self.compare(setup(3,domains=True),[1,2],192)

    def test_gate(self):
        # ここでは GPU 自体は使わず、本番と別のディレクトリで事前照合の経路だけ検査。
        with redirect_stdout(io.StringIO()),patch.object(pause,"STORE",self.path.parent),patch.object(arena,"prepare"), \
                patch.object(arena,"load",return_value=(1,)),patch.object(arena,"fast",return_value=1):
            pause.gpu_control()
            note=plan.read(self.path.parent/"control.json")
            self.assertEqual(note["games"],192)
            self.assertEqual(note["steps"],227)
            pause.gpu_control()
            self.assertEqual(arena.prepare.call_count,1)

    def test_policies(self):
        self.compare(setup(16,matrix=True),[0],0)

    def test_deep(self):
        # 256探索中の葉、複数の相手、再開不能の破損・異なる割付。
        cfg=setup(256)
        with self.assertRaises(Break):
            interrupted(self.path,[0,1],cfg,0,442)
        state=pause.Checkpoint(self.path,cfg,192)
        state.resume(None)
        with np.load(self.path,allow_pickle=False) as f:
            data=dict(f)
        with self.assertRaises(Break):
            interrupted(self.path,[0,1],cfg,0,621)
        data["tree"][50]^=1
        np.savez(self.path,**data)
        with self.assertRaisesRegex(ValueError,"破損"):
            interrupted(self.path,[0,1],cfg,0,712)

    def test_late(self):
        # 変更不能後、対局が終わる前の専用エンジン待ちも全件復元できる。
        def runner():
            r=Runner(192,2,1,785)
            lib.fr_research(r.h,785)
            lib.fr_full_reads(r.h,1)
            r.config(sims=3,noise_plies=16,keep=1,consult=0,judge=3)
            v=rules(**plan.variants()[plan.CHECK])
            r.jobs([(v,0,i%3,(i//3)%2) for i in range(192)],loop=False)
            r.prefixes([()]*192,range(192),[-1]*192)
            return r
        r=runner()
        count=0
        while any(b["m"] for b in r.b) or count<2:
            r.step([0])
            count+=1
            if count==71:
                data=pause.pack(r.h)
                copy=runner()
                pause.unpack(copy.h,data)
                np.testing.assert_array_equal(data,pause.pack(copy.h))
        data=pause.pack(r.h)
        copy=runner()
        pause.unpack(copy.h,data)
        np.testing.assert_array_equal(data,pause.pack(copy.h))
        a,b=r.results(),copy.results()
        self.assertLess(len(a),192)
        self.assertGreater(len(a),0)
        np.testing.assert_array_equal(a,b)
        with self.assertRaises(ValueError):
            bad=runner()
            pause.unpack(bad.h,data[:-2].copy())


if __name__=="__main__":
    unittest.main()
