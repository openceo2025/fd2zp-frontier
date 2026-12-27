"""開始を選ぶ人だけを変えた人工標本と、集計前の同一乱数単位の検査。"""
from pathlib import Path
import json
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from frontier import service_controls as c


def sample(win):
    games={}
    for group in ["0-0","1-1","0-1","1-0"]:
        a,b=map(int,group.split("-"))
        x=np.zeros((48,40))
        for i,row in enumerate(x):
            left=i//3%2
            first,other=(a,b) if left else (b,a)
            row[1:5]=[i%3,left,1 if win(first,other,i//6%2)==i%3 else -1,1]
        games[group]=x
    return games


class Controls(unittest.TestCase):
    def test_self(self):
        report=c.opening(sample(lambda i,j,k:i))
        self.assertAlmostEqual(report["random"]["mid"],1/3)
        self.assertAlmostEqual(report["global"]["mid"],.5)
        self.assertAlmostEqual(report["self"]["mid"],1.)
        self.assertAlmostEqual(report["match_vs_self"]["mid"],0)
        self.assertEqual(report["test_games"],96)
        self.assertEqual(report["self_weights"],{"0":[1.,0.,0.],"1":[0.,1.,0.]})

    def test_known_opponent(self):
        report=c.opening(sample(lambda i,j,k:(i+j)%2))
        self.assertAlmostEqual(report["self"]["mid"],.5)
        self.assertAlmostEqual(report["match_vs_self"]["lo"],.5)
        self.assertAlmostEqual(report["match_vs_random"]["hi"],2/3)

    def test_holdout_and_transfer(self):
        x=sample(lambda i,j,k:1-k)
        self.assertEqual(c.opening(x)["global"]["high"],0)
        other=sample(lambda i,j,k:2)
        cross=c.opening(other,x)
        self.assertEqual(cross["self"]["mid"],0)
        self.assertEqual(cross["test_games"],192)
        for values in x.values():values[:,4]=9
        self.assertAlmostEqual(c.opening(other,x)["match_vs_random"]["low"],-2/3)
        self.assertAlmostEqual(c.opening(other,x)["match_vs_random"]["high"],2/3)

    def test_prefixes(self):
        a=np.array([10,c.TO,11,c.TO+1,8])
        self.assertEqual(c.matched(a,a.copy()),(1,1,1))
        for j,want in ((1,(0,0,0)),(2,(1,0,0)),(4,(1,1,0))):
            b=a.copy()
            b[j]+=2
            self.assertEqual(c.matched(a,b),want)
        self.assertEqual(c.matched(a[2:3],a[2:4]),(0,0,0))

    def test_shared_seed(self):
        # 数値条件が2つでも、同じ乱数なので各開始4抽出単位。その中の各対は同じ方向を向く。
        s=c.p.Stage("control-test","scan",4,("0-0",),4,3,154,48,24)
        name=next(iter(dict(s.blocks())))
        opts=dict(list(c.p.variants().items())[:4])
        x=np.zeros((48,40))
        u=np.arange(48)
        x[:,0]=u%4
        x[:,1]=u//4%3
        x[:,2]=u//12%2
        x[:,3]=(u%2)*(1-2*(u//24))
        x[:,4]=1
        x[:,25]=u+1
        with tempfile.TemporaryDirectory() as folder,patch.object(c.p,"GAMES",Path(folder)), \
                patch.dict(c.p.BY_NAME,{s.name:s}):
            path=Path(folder)/s.tag/name
            path.parent.mkdir()
            np.savez(path,x=x,moves=u%2,offsets=np.arange(49),
                     cfg=json.dumps(dict(rules=opts,seed=s.seed)))
            report=dict(rules=opts,blocks={name:{"sha256":c.p.sha(path)}})
            result=c.paired(s.name,report)["0"]
            self.assertEqual(result["seeds"],4)
            self.assertEqual(result["pairs"],8)
            self.assertEqual(result["same_complete"],0.)
            self.assertEqual(result["different_result_when_finished"],1.)
            self.assertEqual(result["score_delta"]["mid"],0.)
            self.assertAlmostEqual(result["score_delta"]["hi"],c.Z*np.sqrt(.125))


if __name__=="__main__":
    unittest.main()
