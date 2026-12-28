import unittest

import numpy as np

from frontier.service_mate_gain import K, intervene, evaluate


def row(game,ply,selected=0,hit=0,phase=1,force=1):
    a=np.zeros(len(K),np.int32)
    values=dict(game=game,who=ply%2,ply=ply,phase=phase,force=force,selected=selected,hit=hit)
    for name,value in values.items():a[K[name]]=value
    return a


class MateGain(unittest.TestCase):
    def test_first_eligible_only(self):
        block=np.stack([row(0,24,1,1),row(0,15),row(0,17,1),row(1,16,1),
                        row(1,17,1,1,2),row(1,19,force=0)])
        cases={("finish",0):[-1,0], ("declare",0):[1,-1], ("find",0):[1,-1],
               ("find",-1):[-1,-1], ("find",1):[1,0], ("from_17",0):[1,0]}
        for (kind,side),expected in cases.items():
            self.assertEqual(intervene(block,2,kind,side).tolist(),expected)

    def test_original_draws_losses_and_turns(self):
        games=np.zeros((6,40))
        games[:,2]=[0,0,0,1,1,1]
        games[:,3]=[-1,0,1,1,1,0]
        changed=np.array([1,1,0,-1,0,0])
        values=evaluate([(games,changed)],0)
        self.assertAlmostEqual(values["gain"]["mid"],.5/6)
        self.assertAlmostEqual(values["first"]["mid"],4.5/6)
        self.assertEqual(values["by_actor"],[dict(n=2,w=0,d=1,l=1),dict(n=1,w=0,d=0,l=1)])

    def test_cut_cannot_hurt_better_second(self):
        games=np.zeros((4,40))
        games[:,2]=[0,0,1,1]
        games[0,4]=9
        values=evaluate([(games,np.zeros(4))],-1)
        self.assertAlmostEqual(values["gain"]["low"],-.25)
        self.assertAlmostEqual(values["gain"]["high"],0.)
        self.assertAlmostEqual(values["first"]["high"]-values["first"]["low"],.25)
        with self.assertRaises(ValueError):
            evaluate([(games,np.array([-1,0,0,0]))],-1)

    def test_bad_row_id(self):
        with self.assertRaises(ValueError):
            intervene(np.stack([row(-1,19)]),1,"find",0)


if __name__=="__main__":unittest.main()
