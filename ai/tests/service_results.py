"""得意・先後・開始と、方針を入れ替えた対局の検算。盤を使わない人工標本。"""
from pathlib import Path
from datetime import datetime,timezone
import json
import os
import sys
import tempfile
import unittest
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.update(FRONTIER_REPLY="1", CUDA_VISIBLE_DEVICES="-1")
from frontier import service_results as sr,service_brief


def sample(k=1):
    x=np.zeros((12*3*k,40),np.float32)
    v=np.arange(len(x))
    x[:,0]=v%k
    x[:,1]=(v//k)%3
    x[:,2]=(v//k//3)%2
    x[:,4]=1
    x[:,7]=1
    x[:,25]=v+1
    return x


class Results(unittest.TestCase):
    def test_monitor_summary(self):
        # 監視記録の空白、他の試験、壊れた最終行を「計算中」として水増ししない。
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"log"
            with path.open("w") as f:
                for t,run,why in [(1,"service-scan3","run"),(6,"other","media"),
                      (9,"service-scan3","iron-measure"),(15,"service-scan3","run"),
                      (122,"service-scan3","office-schedule"),(133,"service-scan3","run")]:
                    print(json.dumps(dict(time=datetime.fromtimestamp(t,timezone.utc).isoformat(),
                                          task=["experiment",run],action=why)),file=f)
                f.write('{"incomplete":')
            rows=service_brief.allocation(path,132)
            self.assertEqual([v for _,v in rows],[8,6,10,107])

    def test_role_and_start(self):
        v=sample()
        v[:,3]=np.where(v[:,2]==1,1,-1)
        res=sr.expertise(v,(0,2))
        self.assertAlmostEqual(res["left"]["mid"],1.)
        self.assertAlmostEqual(res["first_own"]["mid"],.5)
        self.assertAlmostEqual(res["first_equal"]["mid"],.5)
        self.assertFalse(res["point"])
        self.assertTrue(sr.expertise(v)["stronger_each"])
        v[:,3]=np.where(v[:,1]==np.where(v[:,2]==1,0,2),1,0)
        res=sr.expertise(v,(0,2))
        self.assertAlmostEqual(res["first_own"]["mid"],1.)
        self.assertAlmostEqual(res["left_own"]["mid"],.5)
        self.assertAlmostEqual(res["first_equal"]["mid"],2/3)
        self.assertAlmostEqual(res["left"]["mid"],.5)

    def test_crossfit(self):
        v=sample()
        v[:,3]=np.where(v[:,1]==1,1,-1)
        result=sr.choose_opening({"0-0":v})
        self.assertAlmostEqual(result["difference"],2/3)
        v[:,3]=np.where(v[:,1]==np.arange(len(v))//6%2,1,-1)
        # 学習に使った側に戻っていれば正の利得。別の半分では必ず負ける。
        result=sr.choose_opening({"0-0":v})
        self.assertAlmostEqual(result["difference"],-1/3)
        v[:,4]=9
        result=sr.choose_opening({"0-0":v})
        self.assertAlmostEqual(result["difference"],0.)
        self.assertEqual(result["folds"][0]["weights"],[1/3]*3)

    def test_policy(self):
        v=sample(16)
        v[:,3]=np.sign((v[:,0]//4)-(v[:,0]%4))
        res=sr.policy({"2-2":v})
        self.assertEqual(res["effective_seeds"],36)
        self.assertEqual(res["payoff"][1][0]["n"],36)
        self.assertAlmostEqual(res["payoff"][1][0]["mid"],1.)
        self.assertAlmostEqual(res["payoff"][0][1]["mid"],0.)
        v[:,3]=1 # 常に先手勝ち。席を入れ替えると全組で50%。
        res=sr.policy({"2-2":v})
        self.assertTrue(all(abs(w["mid"]-.5)<1e-10 for line in res["payoff"] for w in line))
        v[12,28]=1  # 一切使わない側が使っている
        with self.assertRaises(ValueError):
            sr.policy({"2-2":v})
        v[12,28]=0
        v[8,28]=1
        v[8,9]=30
        with self.assertRaises(ValueError):
            sr.policy({"2-2":v})
        v[8,9]=31
        sr.policy({"2-2":v})

    def test_cut_and_judge(self):
        v=sample()
        v[0,4]=9
        v[1,:4]=[0,1,0,1]
        v[1,26:28]=[1,-.96]
        v[1,7]=3
        v[1,11]=30
        e=sr.expertise(v)
        self.assertAlmostEqual(e["left"]["high"]-e["left"]["low"],1/36)
        r=sr.judge(v)
        self.assertEqual(r["seen"]["n"],1)
        self.assertEqual(r["confidence"]["lost"],1)
        self.assertEqual(r["confidence"]["remaining20"],1)
        self.assertEqual(sum(t["n"] for t in r["all_starts"]),35)


if __name__=="__main__":
    unittest.main()
