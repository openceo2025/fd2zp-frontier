import unittest
import numpy as np

from frontier.service_hold import PASS,KEEP,TO,NONE,USE,HOLD,DIFFERENT,classify,metric,opportunity


class HoldTest(unittest.TestCase):
    def test_change_on_even_pass(self):
        line=[3,KEEP,PASS,TO,7]
        self.assertEqual(opportunity(line,1),(1,1,1))
        self.assertEqual(opportunity(line,-1),(3,1,2))
        self.assertIsNone(opportunity([5,TO],-1))

    def test_second_phase(self):
        line=[7,TO+1,2,3,PASS,KEEP]
        self.assertEqual(opportunity(line,-1),(5,2,3))
        self.assertEqual(classify([line,line[:-1]+[TO+2],line,line],-1),(HOLD,2,3))

    def test_exact_history(self):
        a,b,c=[7,TO],[7,KEEP],[6,TO]
        self.assertEqual(classify([a,a,b,b],1),(USE,1,1))
        self.assertEqual(classify([b,a,b,b],1),(HOLD,1,1))
        self.assertEqual(classify([b,c,b,b],1)[0],DIFFERENT)
        self.assertEqual(classify([a,b,b,b],-1)[0],NONE)
        with self.assertRaises(ValueError):classify([a,b,b,b],1)

    def test_pairing_matters(self):
        values=np.tile([0.,1.],(4,1))
        group=np.array([0,0,1,1])
        data=metric(values,np.ones_like(values,bool),group)
        self.assertEqual(data,dict(mid=.5,lo=.5,hi=.5))
        self.assertIsNone(metric(values,np.zeros_like(values,bool),group))


if __name__=="__main__":unittest.main()
