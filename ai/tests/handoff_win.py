"""テスト用の別名のWindows Jobと偽のGPU情報。実際の他の作業に触れない。"""
import contextlib
import ctypes as C
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from frontier import coexist as gate, sharing


def pretend(name, root, index):
    """通常の子と同じJobに参加し、専用エンジンの代わりにスリープだけの孫を作る。"""
    def run(*args, **kwargs):
        if index==4:
            return
        cmd=[sys._base_executable, "-B", "-c", "import time; time.sleep(15)"]
        sub=subprocess.Popen(cmd,creationflags=subprocess.CREATE_NO_WINDOW)
        signal=root/f"started-{index}"
        f=signal.with_suffix(".tmp")
        f.write_text(json.dumps([os.getpid(), sub.pid]))
        f.replace(signal)
        if index==3:
            os.environ["FRONTIER_OFFER_AT"]="0"
            sharing.offer_at_checkpoint()
            raise RuntimeError("missing voluntary handoff")
        sub.wait(timeout=20)
    with patch.object(gate.runpy, "run_module", run):
        gate.child(name, ["frontier.test"])


def alive(pid):
    k=C.WinDLL("kernel32", use_last_error=True)
    k.OpenProcess.restype=gate.H
    h=k.OpenProcess(0x100000,False,pid)
    if h:
        try:
            return k.WaitForSingleObject(gate.H(h),0)==258
        finally:
            k.CloseHandle(gate.H(h))
    if C.get_last_error()!=87:
        raise C.WinError(C.get_last_error())
    return False


@unittest.skipUnless(os.name=="nt","requires Windows Job objects")
class Handoff(unittest.TestCase):
    def test_actual_process_tree(self):
        # 本番シングルトン、測定中のGPU、実際の予定・退避用ファイルは使用しない。
        real=gate.k
        class Kernel:
            def CreateMutexW(self,security,owner,name):
                return real.CreateMutexW(security,owner,"Local\\FD2ZP-test-"+uuid.uuid4().hex)
            def __getattr__(self,key):
                return getattr(real,key)
        class Fast:
            delta=0
            def monotonic(self):
                return time.monotonic()+self.delta
            def sleep(self,dt):
                self.delta+=dt
                time.sleep(.025)
        clock=Fast()
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            starts=[]
            child_pids=[]
            class Processes:
                def __getattr__(self,key):
                    return getattr(subprocess,key)
                def Popen(self,cmd,**kwargs):
                    index=len(starts)+1
                    if index>4:
                        raise AssertionError("unexpected restart")
                    for pid in child_pids:
                        if alive(pid):
                            raise AssertionError("orphan from past worker")
                    starts.append(clock.monotonic())
                    return subprocess.Popen([sys.executable,"-B",str(Path(__file__).resolve()),
                        "--pretend",cmd[6],str(root),str(index)],creationflags=subprocess.CREATE_NO_WINDOW,
                        cwd=gate.ROOT.parent,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL)
            class Priority:
                def safe(self):
                    n=len(starts)
                    if n in (1,2):
                        marker=root/f"started-{n}"
                        if marker.exists():
                            child_pids.extend(json.loads(marker.read_text()))
                            marker.unlink()
                            return "office-schedule" if n==1 else "iron-cockpit"
                    return ""
            def sample():
                return dict(util=3,temp=54,free=9200,render=[]),set()
            with patch.object(gate,"k",Kernel()),patch.object(gate,"ROOT",root), \
                patch.object(gate,"STOP",root/"stop"),patch.object(gate,"Neighbors",Priority), \
                patch.object(gate,"time",clock),patch.object(gate,"sp",Processes()), \
                patch.object(gate,"sample",sample),patch.object(gate,"host_room",lambda:{}), \
                patch.dict(os.environ,{"FRONTIER_NEIGHBORS":"1","FRONTIER_UNTIL_UTC":"",
                                       "FRONTIER_MAX_MINUTES":"5","CUDA_VISIBLE_DEVICES":"-1"}):
                with contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(gate.supervise(["frontier.test"]),0)
            child_pids.extend(json.loads((root/"started-3").read_text()))
            self.assertEqual(len(child_pids),6)
            for pid in child_pids:
                self.assertFalse(alive(pid))
            self.assertEqual(len(starts),4)
            self.assertGreaterEqual(starts[1]-starts[0],25)
            self.assertGreaterEqual(starts[2]-starts[1],25)
            self.assertGreaterEqual(starts[3]-starts[2],sharing.OFFER_SECONDS)
            actions=[json.loads(x)["action"] for x in (root/"data"/"gpu-study.jsonl").read_text().splitlines()]
            self.assertEqual(actions.count("run"),4)
            self.assertIn("office-schedule",actions)
            self.assertIn("iron-cockpit",actions)
            self.assertEqual(actions.count("cooldown"),3)


if __name__=="__main__":
    if sys.argv[1:2]==["--pretend"]:
        pretend(sys.argv[2],Path(sys.argv[3]),int(sys.argv[4]))
    else:
        unittest.main()
