"""割付、版の符号化、再開、選抜、棋譜の不整合をCPUのみで検査する。"""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.update(FRONTIER_REPLY="1", CUDA_VISIBLE_DEVICES="-1")
from frontier import service_plan as p, service_eval as e
from frontier.core import rules,rules_dict
from frontier.edition import game_rules,edition
from frontier.arena import batches,portions
from types import SimpleNamespace


class Study(unittest.TestCase):
    def test_plan(self):
        p.validate()
        self.assertEqual(sum(s.games for s in p.STAGES),300000)
        self.assertEqual(len(p.variants()),24)
        for s in p.STAGES:
            want={}
            for j,g in enumerate(s.groups):
                for b,n,name in batches(SimpleNamespace(tag="isolated-schedule-test",blocks=1,n=s.n,chunk=s.chunk),s.k,g):
                    want[g+"-"+name+".npz"]=g,n,s.seed+j*100003+b*1009
                    chunks=list(portions(n,s.k,s.piece))
                    self.assertEqual(sum(m for (_,m) in chunks),n)
                    self.assertTrue(all(m*s.k*3==s.piece for _,m in chunks))
            self.assertEqual(dict(s.blocks()),want)
            self.assertEqual(sum(3*s.k*t[1] for t in want.values()),s.games)

    def test_web(self):
        all=p.variants()
        for id,name in (("frontier-study-15-check",p.CHECK),("frontier-study-15",p.BASELINE),
                        ("frontier-study-23","wait23-ordinary")):
            self.assertEqual(game_rules(edition(id)),all[name])
        for spec in all.values():
            self.assertEqual(spec,rules_dict(rules(**spec)))
        for opt in (dict(again=1),dict(response=0),dict(spark=0),dict(limit2=30),dict(check_reply=False)):
            with self.assertRaises(ValueError):rules(**dict(all[p.CHECK],**opt))
        with self.assertRaises(ValueError):rules(response=3)

    def test_no_double_count(self):
        with tempfile.TemporaryDirectory() as d, patch.object(p,"GAMES",Path(d)):
            stage=p.BY_NAME["final256"]
            name=next(iter(dict(stage.blocks())))
            target=Path(d)/stage.tag/name
            pieces=target.parent/"pieces"
            pieces.mkdir(parents=True)
            (pieces/f"{target.stem}-0-200.npz").touch()
            self.assertEqual(stage.progress(),(0,600))
            target.touch()
            self.assertEqual(stage.progress(),(1200,0))
            (target.parent/"foreign.npz").touch()
            with self.assertRaises(ValueError):stage.progress()

    def test_selection(self):
        def mock(loss,blocked=20):
            return dict(excess=loss,access=dict(no_offer=blocked,games=100),short=1,count=[10,90,0])
        models=["a","b","c"]
        a=dict(choices={"a":mock(0,10),"b":mock(.004,2),"c":mock(0,3)})
        b=dict(choices={"a":mock(0,10),"b":mock(.001,2),"c":mock(.001,3)})
        self.assertEqual(e.rank(models,[a,b])[0][0],"a")
        self.assertEqual(e.rank(models,[a])[0][0],"c")

    def test_fixed_report(self):
        with tempfile.TemporaryDirectory() as d:
            f=Path(d)/"x.json"
            p.write(f,dict(game=1),freeze=True)
            p.write(f,dict(game=1),freeze=True)
            with self.assertRaises(ValueError):p.write(f,dict(game=2),freeze=True)

    def test_replay(self):
        path=p.GAMES/"trial256"/"0-0-000.npz"
        if not path.exists():self.skipTest("過去の棋譜なし")
        with np.load(path,allow_pickle=False) as src:
            cfg=json.loads(str(src["cfg"]))
            x,idx,moves=src["x"],src["offsets"],src["moves"]
        actual=e.access(e.replay(cfg,x,idx,moves))
        self.assertEqual((actual["games"],actual["no_offer"]),(400,120))
        bad=x.copy()
        bad[0,3]=1 if x[0,3]!=1 else -1
        with self.assertRaises(ValueError):e.replay(cfg,bad,idx,moves)
        moves[0]=65535
        with self.assertRaises(ValueError):e.replay(cfg,x,idx,moves)


if __name__=="__main__":
    unittest.main()
