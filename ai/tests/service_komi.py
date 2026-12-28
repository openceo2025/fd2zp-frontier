"""終局図を固定したコミの追加検査。"""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from frontier.service_komi import rescore, summary, area


def example():
    x=np.zeros((6,40),np.float32)
    x[:,1]=[0,1,2,0,1,2]
    x[:,3]=[1,-1,-1,0,1,0]
    x[:,4]=[7,7,7,9,8,3]
    x[:,5]=[1,1,1,1,2,0]
    x[:,21]=[.5,.5,.5,.5,-1,0]
    return x


class Komi(unittest.TestCase):
    def test_color_and_cut(self):
        x=example()
        a=rescore(x,2.5,1.5)
        self.assertEqual(a[:,3].tolist(),[-1,1,1,0,1,0])
        self.assertEqual(summary(a)["first"],[.25,1.,.75])
        self.assertEqual(summary(a)["rows"][0]["cut"],1)
        np.testing.assert_array_equal(a[3:],x[3:])
        np.testing.assert_array_equal(rescore(a,1.5,2.5),x)
        np.testing.assert_array_equal(x,example())

    def test_draws(self):
        r=summary(rescore(example(),2.5,2.))
        self.assertEqual(r["first"],[.5,.75,.5])
        self.assertEqual(r["draws"],4)
        self.assertEqual(r["gap"],.25)

    def test_reject(self):
        for col,bad in [(5,2),(21,1.),(21,70.5),(21,-.5),(3,0)]:
            x=example()
            x[0,col]=bad
            with self.assertRaises(ValueError):
                rescore(x,2.5,1.5)
        with self.assertRaises(ValueError):
            summary(example()[:3][[0,0,2]])

    def test_area(self):
        self.assertEqual(area("."*64),(0,0))
        self.assertEqual(area("P"+"."*63),(64,0))
        self.assertEqual(area("K"+"."*62+"n"),(1,1))
        self.assertEqual(area("Q"*31+"p"*33),(31,33))
        # h1とa2の空点は連結せず、上下左右と盤端だけで所属が決まる。
        self.assertEqual(area("P"*7+"."+".ppppppP"+"p"*48),(9,54))
        self.assertEqual(area("p"+"P"*6+"."+".ppppppP"+"p"*48),(8,56))
        with self.assertRaises(ValueError):
            area("?"*64)


if __name__=="__main__":
    unittest.main()
