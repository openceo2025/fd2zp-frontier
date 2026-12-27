"""同じPCの別のGPU計算を優先して、再開可能な調査を1つだけ実行する（Windows）。
例: python -m frontier.coexist frontier.arena baseline
別プロセスからは自分が起動した Windows Job だけを管理。利用中の他アプリの設定やモデルには触らない。
"""
import ctypes as C
import datetime
import json
import mmap
import os
import pathlib
import re
import runpy
import subprocess as sp
import sys
import time
import uuid

from .gpu_idle import Query, Standby
from .sharing import HANDOFF, OFFER, OFFER_SECONDS, Neighbors

ROOT = pathlib.Path(__file__).resolve().parents[1]
STOP = ROOT / "models" / "stop"
H = C.c_void_p
if os.name == "nt":
    k = C.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = k.OpenJobObjectW.restype = k.CreateMutexW.restype = H


def check(ok):
    if not ok:
        raise C.WinError(C.get_last_error())
    return ok


def parse_gpu(s):
    """WDDM の描画専用 PID を除く。計算兼描画でも計算アプリなら譲る。"""
    m = re.search(r"(\d+)C\s+P\d+\s+(\d+)W\s*/\s*\d+W\s*\|\s*(\d+)MiB\s*/\s*(\d+)MiB\s*\|\s*(\d+)%", s)
    if not m or "Processes:" not in s:
        raise ValueError("GPUの利用状況を読み取れません")
    temp, watts, used, cap, util = map(int, m.groups())
    entries = re.findall(r"\|\s+0\s+\S+\s+\S+\s+(\d+)\s+(C(?:\+G)?)\s+([^\n]+)",s)
    cg = r"(?i)(pythonw?|ollama|llama[-_]server|unrealeditor(?:-cmd)?|blender|katago|koboldcpp|comfyui|llmster)\.exe\b"
    pids = {int(pid) for pid,typ,name in entries if typ=="C" or re.search(cg,name)}
    # バッチ描画は C、エディタ内は C+G で載ることがある。ほかの計算（R10など）は即座に解放。
    render = [int(pid) for pid,typ,name in entries if re.search(r"(?i)(unrealeditor(?:-cmd)?|blender)\.exe\b",name)]
    return dict(temp=temp, watts=watts, free=cap-used, util=util,render=render), pids


def sample():
    result = sp.run(["nvidia-smi"], capture_output=True, timeout=8, creationflags=sp.CREATE_NO_WINDOW, check=True)
    return parse_gpu(result.stdout.decode("utf8", errors="replace"))


class MemoryEx(C.Structure):
    _fields_=[("length",C.c_uint32),("load",C.c_uint32)]+[
        (x,C.c_uint64) for x in ("total","available","limit","commit","virtual","free","extended")]


def host_room():
    """GPUの専用メモリが空いていても、Windows側で確保できない場合は待つ。"""
    m=MemoryEx()
    m.length=C.sizeof(m)
    check(k.GlobalMemoryStatusEx(C.byref(m)))
    return dict(ram=m.available//1048576,commit_free=m.commit//1048576)


def shared_render_until(until, path, now):
    """ユーザーが指定した一時枠。上限は対局停止時刻と5時間。読めなければ従来通り譲る。"""
    if not until:
        return 0
    try:
        stamp = datetime.datetime.fromisoformat(path.read_text(encoding="utf-8").strip())
        if stamp.tzinfo is None:
            return 0
        limit = min(stamp.timestamp(), datetime.datetime.fromisoformat(until).timestamp())
        return limit if now < limit <= now + 5 * 3600 else 0
    except (OSError, ValueError, OverflowError):
        return 0


def status(g, foreign, running):
    if g.get("ram",65536)<(5120 if running else 11264) or g.get("commit_free",65536)<(8192 if running else 16384):
        return "host-memory"
    if g.get("standby"):
        if g["free"]<(6144 if running else 7168):
            return "memory"
        foreign=foreign-set(g["standby"])
    # 許可された対局の時間帯のみ。学習や名前を識別できないGPU計算には適用しない。
    render = set(g.get("render", []))
    shared = g.get("shared_render") and render and foreign <= render
    if shared:
        # 600局単位の推論で初期化前後の差は約0.5GiB。開始時は3GiB、
        # 短い描画ピークでは推論を休止して盤面だけを維持。3分を超えると監督側で解放。
        if g["free"] < (1280 if running else 3072):
            return "memory"
        if running and g["temp"] < 84 and (g["free"] < 2048 or g["temp"] >= 82):
            return "render-pause"
        foreign = foreign - render
    if foreign:
        if foreign.issubset(g.get("render",[])) and g["free"]>=4800 and g["temp"]<84:
            return "render-pause"
        return "other-compute"
    if not shared and g["free"] < (3584 if running else 6400):
        return "memory"
    if g["temp"] >= (84 if running else 78):
        return "heat"
    return ""


def members(job):
    buf = (C.c_size_t * 512)()
    check(k.QueryInformationJobObject(H(job), 3, C.byref(buf), C.sizeof(buf), None))
    n = C.cast(buf, C.POINTER(C.c_uint32))[1]
    return set(buf[1:1+n])


def new_worker():
    # 強制終了した Job には再度参加できない。再開のたびに固有の Job と共有メモリーを作る。
    name = "Local\\FD2ZP-study-" + uuid.uuid4().hex
    job = check(k.CreateJobObjectW(None, name))
    try:
        # JOBOBJECT_EXTENDED_LIMIT_INFORMATION (x64), JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        assert C.sizeof(H) == 8
        limits = C.create_string_buffer(144)
        C.c_uint32.from_buffer(limits, 16).value = 0x2000
        check(k.SetInformationJobObject(H(job), 9, limits, C.sizeof(limits)))
        return name, job, mmap.mmap(-1,1,tagname=name+"-budget"), mmap.mmap(-1,1,tagname=name+"-fault")
    except BaseException:
        k.CloseHandle(H(job))
        raise


def child(name, args):
    job = check(k.OpenJobObjectW(1, False, name))
    check(k.AssignProcessToJobObject(H(job), H(-1)))
    k.CloseHandle(H(job))
    check(k.SetPriorityClass(H(-1), 0x4000))
    os.environ.setdefault("FRONTIER_THREADS", "12")
    os.environ.setdefault("OMP_NUM_THREADS", "2")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    os.environ["FRONTIER_DUTY"] = name + "-budget"
    os.environ["FRONTIER_ERROR"] = name + "-fault"
    if os.getenv("FRONTIER_NEIGHBORS") == "1":
        os.environ["FRONTIER_OFFER_AT"] = str(time.monotonic() + OFFER)
    sys.argv = args
    if args[0] in ("test", "test-restart"):
        print("GPU supervisor child", os.getpid(), flush=True)
        sample()
        if args[0]=="test-restart":
            time.sleep(20)
        return
    if not args[0].startswith("frontier."):
        raise ValueError("frontier 内の再開可能な調査専用です")
    if (os.getenv("FRONTIER_NEIGHBORS")=="1" and len(args)>=2 and args[0]=="frontier.arena"
            and args[1].startswith("service-")):
        from . import service_plan
        if any(args==s.args() for s in service_plan.STAGES):
            from .service_pause import main
            return main(args)
    runpy.run_module(args[0], run_name="__main__")


class PriorityRequest(Exception):
    """監視結果により、GPU を検査するまでもなく譲る。"""


def release_delay(reason, neighbors):
    # 計測の親がまだ生きている間は、最長45秒まで iron-measure として引き続き譲る。
    # 親子関係が切れた後も数秒の余白を取る。OpenCEO や不明の作業は従来のまま。
    if (reason in ("iron-cockpit","iron-measure","media")
            and getattr(getattr(neighbors,"iron",None),"tracked",False)):
        return 10
    return 25


def supervise(args):
    neighbors = Neighbors() if os.getenv("FRONTIER_NEIGHBORS") == "1" else None
    lock = k.CreateMutexW(None, False, "Local\\FD2ZP-GPU-study-v1")
    if C.get_last_error() == 183:
        raise SystemExit("別のフロンティア調査がGPUを使用しています")
    check(lock)
    name, job, duty, fault = new_worker()
    proc = None
    last = 0
    reason = None
    attempts = 0
    cool = 0
    paused = None
    end = time.monotonic() + float(os.getenv("FRONTIER_MAX_MINUTES", 720)) * 60
    until = os.environ.get("FRONTIER_UNTIL_UTC")
    if until:
        end = min(end, time.monotonic() + datetime.datetime.fromisoformat(until).timestamp() - time.time())
    diag = ROOT / "data" / "gpu-study.jsonl"
    share_until = 0
    if not neighbors and args[0] == "frontier.arena" and args[1:2] in (["trial3"], ["trial256"], ["domain-confirm"], ["domain-main"]):
        share_until = shared_render_until(until, diag.with_name("render-priority-until.txt"), time.time())
    diag.parent.mkdir(exist_ok=True)
    query=None
    standby=Standby()
    requested = ""
    try:
        while True:
            if proc is not None and (fault[0] or proc.poll() is not None):
                if not fault[0] and not proc.returncode:
                    return 0
                # Cランタイムの終了処理が専用エンジンを待っている間も、例外を見逃さない。
                # 関係のないプロセスは触らず、自分の子孫だけを解放してから再開する。
                check(k.TerminateJobObject(H(job), 74))
                proc.wait(timeout=30)
                handoff = neighbors and proc.returncode == HANDOFF and not fault[0]
                if not handoff:
                    attempts += 1
                    print("worker exit", proc.returncode, "attempt", attempts, flush=True)
                if attempts >= 3:
                    return proc.returncode or 74
                previous,old,failed=job,duty,fault
                name,job,duty,fault=new_worker()
                old.close()
                failed.close()
                k.CloseHandle(H(previous))
                proc = None
                cool = time.monotonic() + (OFFER_SECONDS if handoff else 30)
            now = time.monotonic()
            if now > end or STOP.exists():
                print("終了時刻または停止の合図", flush=True)
                return 75
            priority = (requested or neighbors.safe()) if neighbors else ""
            requested = ""
            try:
                if priority:
                    # 描画測定の最中は nvidia-smi 自体も起動しない。
                    raise PriorityRequest
                g, pids = sample()
                g.update(host_room())
                foreign = pids - members(job)
                # 他のAIが計算を終えてもCUDAの接続を残す場合がある。
                # 専用メモリに十分な空きがあり、全エンジンが静止中に限り再開する。
                # 測定不能なPIDを待機中と推測しない。
                if share_until and time.time() < share_until:
                    g["shared_render"] = True
                peers=foreign-set(g.get("render",[]))
                if peers and query is None:
                    query=Query()
                facts=query.sample(peers) if peers else {}
                g["standby"]=standby.observe(now,facts)
                if peers:
                    g["committed"]={pid:m//1048576 for pid,(m,_) in facts.items()}
                why = status(g, foreign, proc is not None)
                if neighbors and not why and proc is None and g["util"] >= 70:
                    why = "graphics-load"
            except PriorityRequest:
                g, foreign, why = {}, set(), priority
                cool = max(cool, now + release_delay(priority,neighbors))
                standby = Standby()
                if query is not None:
                    query.close()
                    query = None
            except (ValueError, OSError, sp.SubprocessError) as e:
                standby=Standby()
                if query is not None:
                    query.close()
                    query=None
                g, foreign, why = dict(error=str(e)), set(), "no-monitor"
            # 自分の推論・学習の間にだけ休みを挟む。ドライバーの電力やファンには触らない。
            if why=="render-pause" and proc is not None:
                if paused is None:
                    paused = now
                # 待機中は推論を全停止し、再開時に同じ局面に戻る。
                # ほかの計算プロセス、温度異常、空き不足は status から直ちに解放へ進む。
                if now-paused>180:
                    why="render-release"
            else:
                paused=None
            duty[0] = 100 if why else min(60,max(0,(g.get("temp",84)-76)*9))
            if proc is not None and args==["test-restart"]:
                why="test-yield"
                args=["test"]
            if why and why!="render-pause" and proc is not None:
                check(k.TerminateJobObject(H(job), 75))
                proc.wait(timeout=30)
                previous,old,failed=job,duty,fault
                name,job,duty,fault=new_worker()
                old.close()
                failed.close()
                k.CloseHandle(H(previous))
                proc = None
                if not priority:
                    cool = max(cool, now + (0 if why=="test-yield" else 25))
            if not why and now < cool:
                why = "cooldown"
            if not why and proc is None:
                if neighbors:
                    requested = neighbors.safe()
                    if requested:
                        continue
                proc = sp.Popen([sys.executable, "-B", "-u", "-m", "frontier.coexist", "--child", name, *args],
                                creationflags=sp.CREATE_NO_WINDOW, cwd=ROOT, stdin=sp.DEVNULL,
                                stdout=sys.stdout, stderr=sys.stderr)
            if why != reason or now - last > 60:
                row = dict(time=datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
                           task=args, action=why or "run", other=sorted(foreign), **g)
                with diag.open("a", encoding="utf8") as f:
                    print(json.dumps(row, ensure_ascii=False), file=f)
                if why != reason:
                    print("GPU", row, flush=True)
                reason, last = why, now
            if proc is not None:
                try:
                    fast = g.get("shared_render") and g.get("render")
                    if neighbors:
                        for _ in range(3):
                            try:
                                proc.wait(timeout=.45)
                                break
                            except sp.TimeoutExpired:
                                requested = neighbors.safe()
                                if requested:
                                    break
                    else:
                        proc.wait(timeout=1 if fast or g.get("standby") or g.get("commit_free",65536)<20480 else 4)
                except sp.TimeoutExpired:
                    pass
            else:
                wait=2 if neighbors and why in ("iron-cockpit","iron-measure","iron-preparing","media","cooldown") else 8
                time.sleep(.1 if why=="test-yield" else wait)
    finally:
        if query is not None:
            query.close()
        duty.close()
        fault.close()
        k.CloseHandle(H(job))
        k.CloseHandle(H(lock))


if __name__ == "__main__":
    if sys.argv[1] == "--child":
        child(sys.argv[2], sys.argv[3:])
    else:
        sys.exit(supervise(sys.argv[1:]))
