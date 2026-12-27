"""別アプリの実際の予定・操作は変えない。すべて一時ディレクトリの架空の例。"""
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from frontier import sharing as s,coexist


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat()


class Sharing(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.path = Path(d.name)
        self.now = int(time.time())
        self.apps = set()
        self.gate = s.Neighbors(self.path, lambda: self.apps)
        pause = patch.object(s, "YIELD", self.path / "pause")
        pause.start()
        self.addCleanup(pause.stop)
        (self.path/"turns").mkdir()
        self.put("schedules", schedules=[])
        self.put("queue", messages=[])
        self.put("leave", ids=[])
        self.put("foundations", holds=[], waits=[])
        self.row = dict(employeeId="test", at=iso(self.now), text="明日のネタを決める")

    def put(self, name, **content):
        p = self.path / (name+".json")
        p.parent.mkdir(exist_ok=True, parents=True)
        p.write_text(json.dumps(content), encoding="utf8")

    def test_agenda(self):
        for word in ("朝の投稿", "画像生成", "Xへ告知", "note下書き", "旧r10に依頼", "YouTube", "ComfyUI"):
            self.put("schedules", schedules=[dict(self.row, text=word)])
            self.assertEqual(self.gate.poll(self.now-181), "")
            self.assertEqual(self.gate.poll(self.now-179), "office-schedule")
            self.assertEqual(self.gate.poll(self.now+481), "")
        self.put("schedules", schedules=[dict(self.row, pausedBy="test")])
        self.assertFalse(self.gate.poll(self.now))
        self.put("schedules", schedules=[dict(self.row, text="残り時間を確認。外部投稿・追加予約はしない。")])
        self.assertFalse(self.gate.poll(self.now+3))

    def test_sleep_wake_leave(self):
        self.put("schedules", schedules=[self.row])
        self.put("employees/test/resting", until=iso(self.now+3600))
        self.assertFalse(self.gate.poll(self.now))
        self.assertEqual(self.gate.poll(self.now+3421), "office-schedule")
        self.put("leave", ids=["test"])
        self.assertFalse(self.gate.poll(self.now+3600))
        self.put("leave", ids=[])
        self.put("employees/test/resting", until=iso(self.now-2))
        self.assertEqual(self.gate.poll(self.now), "office-schedule")

    def test_past_and_repeat(self):
        t = s.stamp('2026-12-26T15:01:00Z')  # 日曜午前0時1分
        week = dict(at=iso(t), timeZone="Asia/Tokyo", repeat=dict(every="week",days=[0],time="00:01"))
        self.assertTrue(s.nearby(week,t+7*86400-120))
        self.assertFalse(s.nearby(week,t+86400-120))
        self.assertTrue(s.nearby(dict(week,repeat=dict(every="day", time="00:01")),t+86400-120))
        self.assertTrue(s.nearby(dict(week,repeat=dict(every="hours",hours=6)),t+21600-100))
        self.assertFalse(s.nearby(dict(week,repeat=dict(every="hours",hours=6)),t+22081))
        self.assertTrue(s.nearby(dict(week,repeat=dict(every="day",time="00:01")),t+7*86400+479))

    def test_turn_queue_and_hold(self):
        stale = dict(at=iso(self.now-1900),to="test",text="サムネ制作")
        self.put("queue", messages=[stale])
        self.assertEqual(self.gate.poll(self.now), "")
        self.put("queue", messages=[dict(stale, at=iso(self.now))])
        self.assertEqual(self.gate.poll(self.now+4), "office-queue")
        self.put("turns/req", status="starting",said="絵の生成")
        self.assertEqual(self.gate.poll(self.now+605), "office-working")
        hold=dict(at=iso(self.now),turnId="req")
        self.put("foundations",holds=[hold],waits=[])
        self.assertEqual(self.gate.poll(self.now+606), "office-reserved")
        self.put("turns/req",status="completed",said="画像")
        self.assertEqual(self.gate.poll(self.now+612), "")
        self.put("foundations",holds=[], waits=[dict(at=iso(self.now+613))])
        self.assertEqual(self.gate.poll(self.now+613), "office-wait")
        self.assertEqual(self.gate.poll(self.now+1214), "")

    def test_failed_read_and_priority(self):
        self.apps.add("cockpit.exe")
        self.assertEqual(self.gate.safe(), "iron-cockpit")
        self.apps.clear()
        self.assertFalse(self.gate.safe())
        (self.path/"foundations.json").write_text("{",encoding="utf8")
        self.assertEqual(self.gate.safe(), "office-unreadable")
        self.put("foundations",holds=[dict(turnId="../escape",at=iso(self.now))],waits=[])
        self.assertEqual(self.gate.safe(), "office-unreadable")
        s.YIELD.touch()
        self.assertEqual(self.gate.safe(), "manual-yield")

    def test_checkpoint_gives_device_back(self):
        with patch.dict(os.environ, FRONTIER_DUTY="present", FRONTIER_OFFER_AT="600"), \
             patch.object(os, "_exit") as exit_process:
            with patch.object(time,"monotonic",return_value=599):
                s.offer_at_checkpoint()
                exit_process.assert_not_called()
            with patch.object(time,"monotonic",return_value=601):
                s.offer_at_checkpoint()
                exit_process.assert_called_once_with(s.HANDOFF)

    def test_pair_and_release(self):
        iron=self.gate.iron=s.Iron(self.path/"lab")
        launcher={7:("python.exe",3)}
        app={8:("cockpit.exe",7)}
        other={9:("ffmpeg.exe",99)}
        self.assertEqual(iron.poll(app,self.now),"iron-cockpit")
        self.assertEqual(coexist.release_delay("iron-cockpit",self.gate),25)
        self.assertEqual(iron.poll(app|launcher,self.now),"iron-cockpit")
        self.assertEqual(coexist.release_delay("iron-cockpit",self.gate),10)
        self.assertEqual(coexist.release_delay("office-schedule",self.gate),25)
        self.assertEqual(iron.poll(launcher,self.now+5),"iron-measure")
        self.assertEqual(iron.poll(launcher|other,self.now+7),"media")
        self.assertEqual(coexist.release_delay("media",self.gate),25)
        self.assertEqual(iron.poll(launcher,self.now+28),"iron-measure")
        self.assertEqual(iron.poll({},self.now+29),"")
        self.assertFalse(iron.tracked)
        self.assertEqual(iron.poll(launcher|app,self.now+32),"iron-cockpit")
        self.assertEqual(iron.poll(launcher,self.now+74),"iron-measure")
        self.assertEqual(coexist.release_delay("iron-measure",self.gate),25)
        self.assertEqual(iron.poll(launcher,self.now+79),"")

    def test_instrumentation_lead(self):
        path=self.path/"lab"
        iron=s.Iron(path)
        (path/"run").mkdir(parents=True)
        now=time.time()+0.1
        self.assertEqual(iron.poll({},now),"iron-preparing")
        self.assertFalse(iron.poll({},now+4))
        (path/"run"/"identity.json").touch()
        self.assertEqual(iron.poll({},now+31),"iron-preparing")
        self.assertFalse(iron.poll({},now+36))
        (path/"run"/"index.json").touch()
        self.assertFalse(iron.poll({},now+6))


if __name__ == "__main__":
    unittest.main()
