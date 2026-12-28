import unittest

import numpy as np

from frontier.service_outlet import at_ply, change_stats, rules, p, TURNS
from frontier.core import State, REV


class Outlet(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec=p.variants()["entry6-ordinary"]
        cls.params={t:rules(**dict(spec,hold2=t)) for t in TURNS}

    def test_turn_and_existing_offer(self):
        # 3手目で応じた直後に詰まされる実戦。3手目の機会は使えるが5手目は来ない。
        line=[33043,33106,32913,32930,32877,32917,32989,33108,32918,33142,33087,33125,
              33004,33141,32829,33134,33114,32894,33135,32968,49154,3389,3902,2804,2722]
        self.assertEqual(at_ply(self.params,line,20,3,0,4),1)
        self.assertEqual(at_ply(self.params,line,20,5,0,4),0)
        self.assertEqual(at_ply(self.params,line,20,3,1,4),0)
        self.assertEqual(at_ply(self.params,line,20,3,3,4),0)
        self.assertEqual(at_ply(self.params,line,20,1,3,4),1)

    def test_mate_has_priority(self):
        # 64探索 1-1-000-00 行54。権利を持つ人自身が詰ませた対局。
        line=[33114,32914,33043,33058,33066,33036,32906,33121,33108,32947,32946,32977,
              32848,32890,49154,1875,268,144]
        s=State(REV,self.params[3])
        for code in line:
            self.assertIn(code,s.moves())
            s.apply(code)
        self.assertEqual(s.info()["reason"],2)
        self.assertEqual(at_ply(self.params,line,14,3,0,3),2)
        with self.assertRaises(ValueError):at_ply(self.params,line,13,3,0,3)

    def test_overlaps_are_counted_once(self):
        no=np.array([True,False,True,True,False])
        a=np.zeros((5,len(TURNS)),int)
        a[:,1]=[2,1,1,0,0]
        b=np.array([1,1,0,1,1])
        v=change_stats(no,a,b,np.array([False,True,True,False,False]))["windows"]["3"]
        self.assertEqual((v["new"],v["sooner"],v["both"],v["other_move_only"]),(2,1,1,1))
        self.assertEqual(v["with_check"],dict(new=3,remaining=0,sooner=2,mate_available=1))


if __name__=="__main__":unittest.main()
