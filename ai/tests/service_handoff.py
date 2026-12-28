"""手順の差がいつ始まるかと、切り上げ局の集計。"""
from collections import defaultdict
from pathlib import Path
import sys
import unittest
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from frontier.service_handoff import TO, bucket, summarize, encode_move


class Handoff(unittest.TestCase):
    def test_difference(self):
        a=np.array([17,TO+2,1,2,TO,5,6])
        self.assertEqual(bucket(a,a),"identical")
        for i,v in enumerate(["before_first","before_first","before_second","before_second",
                              "before_second","after_transfer","after_transfer"]):
            b=a.copy()
            b[i]+=1
            self.assertEqual(bucket(a,b),v)

    def test_no_second(self):
        a=np.array([35,TO+1,19,17])
        self.assertEqual(bucket(a,a[:-1]),"before_second")
        self.assertEqual(bucket(a[:1],a),"before_first")

    def test_difference_cut(self):
        data=[defaultdict(list) for _ in range(3)]
        data[1]["after_transfer"]=[None,0,-.5,1]
        r=summarize(data)
        self.assertEqual(r["pairs"],4)
        self.assertEqual(r["by_start"][1]["after_transfer"],dict(n=4,cuts=1,changed=2,total_delta_known=.5))

    def test_legal(self):
        self.assertEqual(encode_move("e2e4"),12+28*64)
        self.assertEqual(encode_move("a7a8q"),48+56*64+4096)
        self.assertEqual(encode_move("b7b8n"),49+57*64+4*4096)
        with self.assertRaises(ValueError):encode_move("0000")


if __name__=="__main__":unittest.main()
