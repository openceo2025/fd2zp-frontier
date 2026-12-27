"""CPUだけで出題例、全応手と30万局分の実行引数を検査する。"""
import contextlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
os.environ.update(FRONTIER_REPLY="1", CUDA_VISIBLE_DEVICES="-1")
from frontier import service_tactics as t, service_eval, arena
from frontier import service_plan as p
from frontier.core import rules,KEEP,TO,GO


class Tactics(unittest.TestCase):
    def test_escape(self):
        prefix=[33043,33106,32913,32930,32877,32917,32989,33108,32918,33142,33087,33125,
                33004,33141,32829,33134,33114,32894,33135,32968,49154,3389,3902,2804]
        old=rules(**p.variants()[p.BASELINE])
        new=rules(**p.variants()[p.CHECK])
        exposed=t.inspect(old,prefix+[2722])
        self.assertEqual(exposed.tolist(),[[23,23,1,1,1,1,1,1,0,2722,1]])
        self.assertTrue(np.array_equal(t.inspect(new,prefix+[KEEP,2722]),exposed))
        self.assertEqual(t.inspect(new,prefix+[TO+GO,49152,49152]).tolist(),[[23,23,1,1,1,1,1,1,1,2722,0]])
        with self.assertRaises(ValueError):t.inspect(old,prefix+[TO+GO,49152,49152])
        with self.assertRaises(ValueError):t.inspect(new,prefix+[2722])

    def test_when(self):
        e=np.zeros((6,len(t.insight.EVENT)),np.float32)
        k=t.insight.E
        e[:,k["sample"]]=e[:,k["phase"]]=1
        e[0,k["actual"]]=1
        for i,vals in enumerate([[0,.2,.2,.2],[0,0,.2,.2],[0,0,0,.2],[0,.2,.2,.04],[.1,0,0,.2],[0,0,0,0]]):
            e[i,k["now0"]:k["now5"]+1]=vals
        v=t.discovery(e)
        self.assertEqual(v["sample"]["all"]["emerged_2_3_5"],[1,1,1])
        self.assertEqual(v["sample_stay"]["all"]["emerged_2_3_5"],[0,1,1])
        self.assertEqual(v["all_switched"]["all"]["emerged_2_3_5"],[1,0,0])
        self.assertEqual(v["sample"]["all"]["vanished"],1)
        json.dumps(v,allow_nan=False)

    def test_config_from_command_line(self):
        # 実際の引数解釈から分割名と設定を取り出し、別に作った照合条件と比べる。
        # ネット読み込み、推論、保存はすべて置換。試験の選抜ファイルも作成しない。
        with contextlib.ExitStack() as ctx:
            root=Path(ctx.enter_context(tempfile.TemporaryDirectory()))
            ctx.enter_context(patch.object(arena,"STORE",root))
            for f,v in [("prepare",None),("check_stop",None),("load",[None]),("fast",None),
                        ("summary",None),("save",None)]:
                ctx.enter_context(patch.object(arena,f,return_value=v))
            ctx.enter_context(patch.object(arena.torch.cuda,"max_memory_reserved",return_value=0))
            ctx.enter_context(contextlib.redirect_stdout(io.StringIO()))
            protocol=p.read(p.REPORT/"protocol.json")
            opts=p.variants()
            total=0
            for stage in p.STAGES:
                variants={"single":protocol["single"]} if stage.name=="single" else \
                    dict(list(opts.items())[:(1 if stage.name=="policy" else stage.k)])
                path=root/"variant.json"
                p.write(path,variants)
                args=stage.args()
                args[args.index("--variants")+1]=str(path)
                planned=dict(stage.blocks())
                def fake(nets,spec,out,piece):
                    nonlocal total
                    g,n,seed=planned.pop(out.name)
                    expected=service_eval.expected(stage,g,n,seed,variants,protocol)
                    self.assertEqual(spec,expected)
                    self.assertEqual(list(spec["rules"]),list(expected["rules"]))
                    self.assertEqual(piece,stage.piece)
                    total+=stage.k*3*n
                    return {"calls":[0,0],"x":None,"evals":1}
                with patch.object(sys,"argv",args),patch.object(arena,"resume",fake):
                    arena.main()
                self.assertFalse(planned)
            self.assertEqual(total,300000)


if __name__=="__main__":
    unittest.main()
