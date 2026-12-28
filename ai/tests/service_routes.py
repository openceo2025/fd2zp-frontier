"""経路の集計テスト。勝ち側、手数の境目、打切り、宣言なしを別々に確かめる。"""
from pathlib import Path
import sys
import unittest
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from frontier.service_routes import by_start


def rows():
    x=np.zeros((6,40))
    x[:,1]=2
    x[:,3]=[1,-1,1,0,1,-1]
    x[:,4]=[2,2,2,2,9,2]
    x[:,5]=[2,0,1,1,0,1]
    x[:,7]=[1,2,3,3,2,3]
    x[:,8]=[33,41,63,56,400,62]
    x[:,9]=[33,16,15,17,18,24]
    x[:,28]=[0,-1,1,1,-1,-1]
    return x


class Routes(unittest.TestCase):
    def test_side(self):
        r=by_start(rows(),2)
        self.assertEqual(r["declared_by_first"]["low"],.75)
        self.assertEqual(r["declared_by_second"],dict(n=3,w=2,d=0,l=0,cut=1,low=2/3,high=1.))
        self.assertEqual(r["first"]["low"],2.5/6)
        self.assertEqual(r["first"]["high"],3.5/6)

    def test_turns(self):
        r=by_start(rows(),2)
        self.assertEqual(r["end_counts"],[1,3,1])
        self.assertEqual(r["by_16"],2)
        self.assertEqual(r["first_plies"],[16.,17.,18.])
        self.assertEqual([a["n"] for a in r["switches"]],[1,2,3])

    def test_no_change(self):
        r=by_start(rows()[:1],2)
        self.assertIsNone(r["first_plies"])
        self.assertIsNone(r["declared_by_first"]["low"])
        self.assertEqual(r["by_16"],0)

    def test_reject(self):
        for col,v in ((1,0),(3,-2),(5,2),(7,1),(9,42),(28,0)):
            x=rows()
            x[1,col]=v
            with self.assertRaises(ValueError):by_start(x,2)


if __name__=="__main__":unittest.main()
