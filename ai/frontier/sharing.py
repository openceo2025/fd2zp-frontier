"""GPU を要求する前から他の仕事に譲る。共有先には一切書き込まない。

FRONTIER_NEIGHBORS=1 のときだけ有効。判断用の時刻は UTC 秒。判定結果に
個人名・依頼文・プロジェクト名・識別子は含めない。標準ライブラリのみ。
"""
import ctypes as C
from ctypes import wintypes as W
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import time

HOME = Path.home() / ".openceo" / "companies" / "default"
YIELD = Path(__file__).resolve().parents[1] / "data" / "yield-gpu"
LEAD = 180                # 通常は3分前から。開始遅れと手動再開も別に観測する。
GRACE = 480
FRESH = 600
OFFER = 15 * 60           # 保存済み境界で自分の Job ごと明け渡す
OFFER_SECONDS = 60
HANDOFF = 73
ACTIVE = {"starting", "running"}
# 指示は実行しない。厳密な言語理解は不要なため、該当を広めにとる。
CREATIVE = re.compile(
    r"GPU|VRAM|グラボ|Comfy|llama[-_ ]?server|ollama|画像|動画|映像|素材|ネタ|ショート|サムネ|"
    r"投稿|ポスト|発信|記事|挿絵|作画|イラスト|トップ絵|漫画|録画|生成|レンダ|YouTube|Shorts|"
    r"(?<![a-z])(?:note|X|Twitter|r10)(?![a-z])|publisher|配信|R１０|企画|撮影|アニメ|ffmpeg", re.I)
RESEARCH_ONLY = re.compile(r"(?:外部投稿|外部への投稿|外部公開).{0,18}(?:[はもし]し?ない|禁止)")
MATERIAL = re.compile(r"GPU|VRAM|画像|動画|映像|生成|グラボ|Comfy|llama|サムネ|ネタ|イラスト|挿絵|企画|レンダ", re.I)
ID = re.compile(r"[a-zA-Z0-9_-]{1,100}")


def creative(text):
    return bool(CREATIVE.search(text) and (not RESEARCH_ONLY.search(text) or MATERIAL.search(text)))


def stamp(value):
    t = datetime.fromisoformat(value)
    if t.tzinfo is None:
        raise ValueError("time zone missing")
    return t.timestamp()


def read(path):
    with path.open("r", encoding="utf-8-sig") as f:
        return json.load(f)


def child_path(folder, component):
    if not ID.fullmatch(component):
        raise ValueError("invalid id")
    return folder / component


def nearby(row, now):
    """通常は at が次回。未消化のまま時刻が過ぎたときは繰返しも先読み。
    実際の予約発火・繰越は OpenCEO が判断。ここからは何も起動しない。
    """
    start = stamp(row["at"])
    if now - GRACE <= start <= now + LEAD:
        return True
    if start > now + LEAD:
        return False
    repeat = row.get("repeat")
    if not repeat:
        return False
    kind = repeat["every"]
    if kind == "hours":
        period = int(repeat["hours"]) * 3600
        if period <= 0:
            raise ValueError("bad repeat")
        return (now + LEAD - start) % period <= GRACE + LEAD
    if kind not in {"day", "week"}:
        raise ValueError("unknown repeat")
    zone = row.get("timeZone", "Asia/Tokyo")
    if zone in ("Asia/Tokyo", "UTC"):
        tz = timezone(timedelta(hours=9 if zone == "Asia/Tokyo" else 0))
    else:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo(zone)
    h, m = map(int, repeat["time"].split(":"))
    local = datetime.fromtimestamp(now, tz)
    for d in (-1, 0, 1):
        target = (local + timedelta(days=d)).replace(hour=h, minute=m, second=0, microsecond=0)
        if kind == "week" and target.isoweekday() % 7 not in repeat["days"]:
            continue
        if now - GRACE <= target.timestamp() <= now + LEAD:
            return True
    return False


def schedule_gate(base, now):
    schedules = read(base / "schedules.json")["schedules"]
    queue = read(base / "queue.json")["messages"]
    leave = set(read(base / "leave.json")["ids"])
    paused = {}
    def wake(employee):
        if employee in leave:
            return float("inf")
        if employee not in paused:
            path = child_path(base / "employees", employee) / "resting.json"
            try:
                value = read(path).get("until")
            except FileNotFoundError:
                value = None
            paused[employee] = stamp(value) if value else 0
        return paused[employee]
    for row in schedules:
        if row.get("pausedBy") or not creative(row["text"]):
            continue
        until = wake(row["employeeId"])
        if until > now + LEAD:
            continue
        if (nearby(row, now) or
                (now - GRACE <= until and stamp(row["at"]) <= now + LEAD) or
                (row.get("lastAt") and now-GRACE <= stamp(row["lastAt"]) <= now)):
            return "office-schedule"
    for row in queue:
        if not creative(row["text"]):
            continue
        until = wake(row["to"])
        if until <= now + LEAD and now - FRESH <= max(until, stamp(row["at"])) <= now + LEAD:
            return "office-queue"
    return ""


def foundation_gate(base, now):
    # この PC では r10 が一人ずつ確保する共用基盤。将来増えても利用を妨げない。
    state = read(base / "foundations.json")
    for hold in state["holds"]:
        path = child_path(base / "turns", hold["turnId"]).with_suffix(".json")
        try:
            live = read(path)["status"] in ACTIVE
        except FileNotFoundError:
            live = False
        if live or now - stamp(hold["at"]) <= 60:
            return "office-reserved"
    if any(now - stamp(w["at"]) <= FRESH for w in state["waits"]):
        return "office-wait"
    return ""


class Turns:
    """予約外・繰越の作業を監視。走査後に残すのは識別子と時刻・真偽だけ。"""
    def __init__(self):
        self.cache = {}

    def gate(self, base, now):
        busy = False
        cache = {}
        with os.scandir(base / "turns") as directory:
            for item in directory:
                if not item.name.endswith(".json") or not item.is_file(follow_symlinks=False):
                    continue
                st = item.stat()
                if now - st.st_mtime > 48 * 3600:
                    continue
                key = (item.name, st.st_mtime_ns, st.st_size)
                if key not in self.cache:
                    turn = read(Path(item.path))
                    active = turn["status"] in ACTIVE and creative(turn.get("said") or "")
                else:
                    active = self.cache[key]
                busy |= active
                cache[key] = active
        self.cache = cache
        return "office-working" if busy else ""


class Process(C.Structure):
    _fields_ = [("size", W.DWORD), ("usage", W.DWORD), ("pid", W.DWORD),
                ("heap", C.c_size_t), ("module", W.DWORD), ("threads", W.DWORD),
                ("parent", W.DWORD), ("priority", W.LONG), ("flags", W.DWORD),
                ("name", C.c_wchar * 260)]


def process_table():
    """WDDM の描画専用アプリも検出。名前と親子関係だけを取得、起動引数は読まない。"""
    k = C.WinDLL("kernel32", use_last_error=True)
    k.CreateToolhelp32Snapshot.restype = W.HANDLE
    snap = k.CreateToolhelp32Snapshot(2, 0)
    if snap == W.HANDLE(-1).value:
        raise C.WinError(C.get_last_error())
    handle = W.HANDLE(snap)
    try:
        proc = Process()
        proc.size = C.sizeof(proc)
        if not k.Process32FirstW(handle, C.byref(proc)):
            raise C.WinError(C.get_last_error())
        out = {}
        while True:
            out[proc.pid]=(proc.name.lower(),proc.parent)
            if not k.Process32NextW(handle, C.byref(proc)):
                if C.get_last_error() != 18:  # ERROR_NO_MORE_FILES
                    raise C.WinError(C.get_last_error())
                return out
    finally:
        k.CloseHandle(handle)


def images():
    return {name for name,_ in process_table().values()}


MEDIA = {"ffmpeg.exe", "ffmpeg64.exe", "blender.exe", "unrealeditor-cmd.exe"}
IRON = Path(__file__).resolve().parents[3]/"mindatlasiron"/"cockpit-lab"/".work"


def process_gate(names):
    if "cockpit.exe" in names:
        return "iron-cockpit"
    if names & MEDIA:
        return "media"
    return ""


class Iron:
    """同じ測定の前後・繰返しの隙間には入らない。外部フォルダからは時刻だけを見る。"""
    def __init__(self, folder=IRON):
        self.folder=folder
        self.parents={}
        self.tracked=False

    def starting(self,now):
        # 計測側は新しい出力フォルダを作り、オプションの最大30秒の測定後に本体を起動する。
        try:
            age=now-self.folder.stat().st_mtime
        except FileNotFoundError:
            return False
        if not 0<=age<=35:
            return False
        if age<=3:
            return True
        with os.scandir(self.folder) as entries:
            for d in entries:
                try:
                    if (not d.is_dir(follow_symlinks=False) or
                            not 0<=now-d.stat(follow_symlinks=False).st_ctime<=35):
                        continue
                    root=Path(d.path)
                    if (root/"identity.json").exists() and not any(
                            (root/f).exists() for f in ("index.json","blocks.json","config.json")):
                        return True
                except FileNotFoundError:
                    continue
        return False

    def poll(self,table,now):
        python={pid for pid,(name,_) in table.items() if name in ("python.exe","pythonw.exe")}
        # 観測した親の終了を待つ。常駐プログラムだった場合にも永久には待たない。
        self.parents={p:end for p,end in self.parents.items() if p in python and 0<end-now<=45}
        for name,p in table.values():
            if name=="cockpit.exe" and p in python:
                self.parents[p]=now+45
        render={p for name,p in table.values() if name=="cockpit.exe" or name in MEDIA}
        self.tracked=bool(self.parents) and render<=self.parents.keys()
        reason=process_gate({name for name,_ in table.values()})
        if reason:
            return reason
        if self.parents:
            if min(self.parents.values())-now<12:
                self.tracked=False
            return "iron-measure"
        if self.starting(now):
            return "iron-preparing"
        return ""


class Neighbors:
    """稼働中、共用基盤と描画は毎回、予約は2秒、作業履歴は5秒間隔で読む。"""
    def __init__(self, base=HOME, processes=None):
        self.base = base
        self.processes = processes
        self.iron = Iron()
        self.turns = Turns()
        self.next_schedule = self.next_turn = 0
        self.scheduled = self.working = ""

    def poll(self, now=None):
        now = time.time() if now is None else now
        if YIELD.exists():
            return "manual-yield"
        reason = (process_gate(self.processes()) if self.processes else self.iron.poll(process_table(),now))
        reason = reason or foundation_gate(self.base, now)
        if reason:
            return reason
        if not now < self.next_schedule <= now + 2:
            self.scheduled = schedule_gate(self.base, now)
            self.next_schedule = now + 2
        if not now < self.next_turn <= now + 5:
            self.working = self.turns.gate(self.base, now)
            self.next_turn = now + 5
        return self.scheduled or self.working

    def safe(self):
        try:
            return self.poll()
        except (OSError, ValueError, TypeError, KeyError, AttributeError, OverflowError):
            return "office-unreadable"


def offer_at_checkpoint():
    """保存の完了直後に、未予告の仕事が空き GPU を発見できる時間を作る。"""
    due = os.environ.get("FRONTIER_OFFER_AT")
    if due and os.environ.get("FRONTIER_DUTY") and time.monotonic() >= float(due):
        print("voluntary device handoff after checkpoint", flush=True)
        # 専用エンジンも含めて親 Job が回収。再開時に保存結果を照合する。
        os._exit(HANDOFF)


if __name__ == "__main__":
    now = time.time()
    print("process", process_gate(images()) or "clear", "reserved", foundation_gate(HOME, now) or "clear",
          "scheduled", schedule_gate(HOME, now) or "clear", "turns", Turns().gate(HOME, now) or "clear")
