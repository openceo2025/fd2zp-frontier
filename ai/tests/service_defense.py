"""人工の分類表で初出・宣言側・先後の混同を調べる。"""
from pathlib import Path
import sys
import unittest
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from frontier.service_defense import K, counts, first_threats


def entry(**kw):
    a=np.zeros(len(K),np.int32)
    for k,t in dict(dict(phase=1,ply=16,force=1,prev=1,options=3),**kw).items():
        a[K[k]]=t
    return a


class Defense(unittest.TestCase):
    def test_first(self):
        a=np.stack([entry(ply=19),entry(ply=6,force=0),entry(game=2,ply=11,phase=2),
                    entry(ply=15),entry(game=1,ply=17)])
        b=first_threats(a)
        self.assertEqual(b[:,K["ply"]].tolist(),[15,17])
        self.assertEqual(counts(b)["before_or_on_16"],1)

    def test_split(self):
        a=np.stack([entry(prev=0),entry(escape=2,escape_squares=1,preempt=1),
                    entry(escape=2,escape_squares=2),entry(preempt=1),entry()])
        r=counts(a)
        self.assertEqual([r[x] for x in ("no_previous","can_stay","can_only_switch","no_defense")],[1,2,1,1])
        self.assertEqual(r["unique_stay_location"],1)

    def test_seats(self):
        a=np.stack([entry(who=1,winner=-1,hit=1),entry(who=0,winner=1),
                    entry(who=0,winner=-1,hit=1),entry(who=1,winner=0)])
        r=counts(a)
        self.assertEqual((r["chosen"],r["chosen_lost"],r["missed_lost"]),(2,1,1))

    def test_shape(self):
        with self.assertRaises(ValueError):counts(np.stack([entry(escape=4)]))
        self.assertEqual(counts(first_threats(np.stack([entry(force=0)])))["n"],0)


if __name__=="__main__":unittest.main()
