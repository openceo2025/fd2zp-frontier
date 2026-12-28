import unittest
import numpy as np

from frontier.service_initiative import classify, inspect, rules, p


class Initiative(unittest.TestCase):
    def test_recorded_opening(self):
        ru=rules(**p.variants()["entry6-ordinary"])
        prefix=[33114,33122,33130,33106,32787,32916,33109,32811,32842,32937]
        y=inspect(ru,prefix)
        self.assertEqual(y.shape,(24,5))
        a=classify(y,33010)
        self.assertTrue(a["allow"])
        self.assertEqual((a["replies"],a["locations"],a["ensure"]),(912,1,4))
        b=classify(y,33100)
        self.assertTrue(b["played_ensure"])
        self.assertEqual(y[y[:,0]==33100,1:].tolist(),[[36,0,0,36]])
        with self.assertRaises(ValueError):inspect(ru,prefix[1:])
        with self.assertRaises(ValueError):inspect(ru,[65535]+prefix[1:])
        with self.assertRaises(ValueError):classify(y,1234)

    def test_nonterminal_and_universal(self):
        # 終局、白が変更できる、全て防げるが黒の次が保証されない、黒に必ず機会。
        table=np.array([[1,0,0,0,0],[2,3,1,0,2],[3,3,0,0,2],[4,3,0,0,3],[5,3,0,1,2]])
        result=classify(table,3)
        self.assertTrue(result["played_safe"])
        self.assertFalse(result["played_ensure"])
        self.assertEqual((result["ensure"],result["first_action"]),(1,4))
        self.assertFalse(classify(table,1)["played_safe"])
        self.assertFalse(classify(table,5)["played_safe"])
        self.assertTrue(classify(table[1:2],2)["cannot_prevent"])
        with self.assertRaises(ValueError):classify(np.array([[1,2,1,0,2]]),1)


if __name__=="__main__":unittest.main()
