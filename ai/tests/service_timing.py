import unittest
import numpy as np

from frontier.service_timing import V,match,summary


def event(local,phase=1,mode=2,side=1,eligible=True):
    a=np.zeros(len(V),np.float32)
    for k,v in dict(local=local,phase=phase,mode=mode,side=side,can_keep=eligible).items():
        a[V[k]]=v
    return a


class CardTiming(unittest.TestCase):
    def test_first_opportunity_per_side(self):
        v=np.stack([event(1,eligible=False),event(14,side=0),event(15),event(16,side=0),
                    event(30,side=0),event(31),event(32,side=0),event(33)])
        self.assertEqual(match(v),[(1,2,1,6),(1,2,2,5)])

    def test_do_not_mix_players_and_phases(self):
        v=np.stack([event(11),event(32,side=0),event(31,phase=2,mode=0)])
        self.assertEqual(match(v),[])

    def test_both_positions_must_be_behind(self):
        early=[.25,.56,.25,.24,1,3]
        late=[.23,.22,.44,.20,3,1]
        rich=[.70,.65,.61,.56,1,3]
        out=summary([(early,late),(rich,early),(rich,rich)])
        self.assertEqual(out["behind"],dict(n=1,early_only=1,late_only=0,both=0,neither=0))
        self.assertEqual(out["squeeze"],dict(n=1,early_only=0,late_only=0,both=1,neither=0))
        self.assertEqual(out["better_wait"]["late_only"],1)
        self.assertEqual(out["right"]["late_only"],1)

    def test_empty(self):
        self.assertEqual(summary([])["better_now"]["n"],0)


if __name__=="__main__":unittest.main()
