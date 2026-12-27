"""C++ エンジンの Python 側の窓口。"""
import ctypes as C
import os
import pathlib
import sys
import traceback

import numpy as np

TWIN = os.getenv("FRONTIER_TWIN") == "1"
REPLY = os.getenv("FRONTIER_REPLY") == "1"
ONE = TWIN or os.getenv("FRONTIER_ONE") == "1"
EVEN = ONE or REPLY or os.getenv("FRONTIER_EVEN") == "1"
WINDOW = EVEN or os.getenv("FRONTIER_WINDOW") == "1"
if REPLY and ONE:
    raise ValueError("王手応答と王の二択・1枚返しは別ビルドです")
if REPLY:
    from .reply_build import build, encode, decode
elif TWIN:
    from .twin_build import build, encode, decode
elif ONE:
    from .one_build import build, encode, decode
elif EVEN:
    from .even_build import build, encode, decode
elif WINDOW:
    from .window_build import build, encode, decode
else:
    from .build import build

ROOT = pathlib.Path(__file__).resolve().parent.parent
NPL, NGL, NPOL, MAXL, NREC, NRULE, NTGT = 24, 64, 79 * 64 + 5, 448, 40, 24, 7
PASS, KEEP, TO = 0xC000, 0xC001, 0xC002
CHESS, GO, REV = 0, 1, 2
MODES = ["チェス", "囲碁", "リバーシ"]
REASONS = ["", "kingCapture", "checkmate", "stalemate", "threefold", "fiftyMove", "insufficientMaterial", "goScore", "reversiCount", "limit"]

# ルールの項目（engine/rules.hpp の enum と同じ順）。値は v1.0 のルール。今のルールは space.py の NOW
RULES = dict(komi=7.5, komi_to=0, hold1=0, hold2=0, limit1=0, limit2=0, right1=0, right2=1, changes=2,
             again=0, kingp=8, nocheck=0, cdraw=0, revkomi=0, safe=0, order=0, kpass=0, free2=0, kingback=0, crown=0,
             spark=0, heirs=0, response=0)
_KEYS = list(RULES)


def rules(**kw):
    if "check_reply" in kw:
        if not REPLY: raise ValueError("王手に応じるには FRONTIER_REPLY=1 が必要です")
        kw=encode(kw)
    elif "quiet_king" in kw or kw.get("kpass",0)==2:
        if not TWIN:raise ValueError("王の二択には FRONTIER_TWIN=1 が必要です")
        kw=encode(kw)
    elif "even_from" in kw:
        if not EVEN:raise ValueError("枚数の試験には FRONTIER_EVEN=1 が必要です")
        kw=encode(kw)
    elif "counter" in kw:
        if not WINDOW:raise ValueError("切り返し試験は FRONTIER_WINDOW=1 が必要です")
        kw=encode(kw)
    elif kw.get("response",0) not in (0,1,2):
        raise ValueError("未定義の早期解禁")
    v = np.zeros(NRULE, np.float32)
    for i, k in enumerate(_KEYS):
        v[i] = kw.pop(k, RULES[k])
    assert not kw, f"知らないルール: {kw}"
    return v


def rules_dict(v):
    info={k: float(v[i]) for i, k in enumerate(_KEYS)}
    return decode(info) if WINDOW else info


lib = C.CDLL(str(build()))
P = C.c_void_p
for name, res, args in [
    ("fr_new", P, [C.c_int, C.c_int, C.c_int, C.c_uint64]), ("fr_free", None, [P]), ("fr_cfg", None, [P, P]),
    ("fr_jobs", None, [P, C.c_int, P, P, P, P, C.c_int]), ("fr_reset", None, [P]),
    ("fr_research", None, [P, C.c_uint64]),
    ("fr_strategy", None, [P, C.c_int]),
    ("fr_policies", C.c_int, [P, C.c_int, P]),
    ("fr_full_reads", None, [P, C.c_int]),
    ("fr_duty", None, [P, P]),
    ("fr_prefix", C.c_int, [P, C.c_int, P, P, P, P]),
    ("fr_view", C.c_int, [P,C.c_int,P,C.c_int,C.c_int,C.c_int,P]),
    ("fr_access", C.c_int, [P,C.c_int,P,C.c_int,P]),
    ("fr_periods", C.c_int, [P,C.c_int,P,C.c_int,P,P]),
    ("fr_premove", C.c_int, [P,C.c_int,P,C.c_int,P]),
    ("st_probe", C.c_int, [P,C.c_int,C.c_int,P]),
    ("st_endings", C.c_int, [P,P]),
    ("st_mates", C.c_int, [P,P]),
    ("st_five", C.c_int, [P,P]),
    ("st_drop", C.c_int, [P,C.c_int]),
    ("st_door", C.c_int, [P,P,C.c_int,P]),
    ("fr_step", C.c_int, [P, C.c_int, P, P, C.c_int, P, P, P, P, P]), ("fr_results", C.c_int, [P, P, C.c_int]),
    ("fr_cap", None, [P, C.c_uint64]), ("fr_total", C.c_uint64, [P]), ("fr_size", C.c_uint64, [P]),
    ("fr_sample", C.c_int, [P, C.c_int, C.c_uint64, C.c_uint64, P, P, P, P, P, P]),
    ("fr_move", C.c_uint64, [P, P]), ("fr_line", C.c_int, [P, C.c_int, P]),
    ("fr_save", C.c_int, [P, C.c_char_p]), ("fr_load", C.c_int, [P, C.c_char_p]),
    ("fr_save_recent", C.c_int, [P, C.c_char_p, C.c_uint64]),
    ("fr_load_mode", C.c_int, [P, C.c_char_p, C.c_int]),
    ("st_new", P, []), ("st_free", None, [P]), ("st_init", None, [P, P, C.c_int]), ("st_copy", None, [P, P]),
    ("st_moves", C.c_int, [P, P]), ("st_apply", None, [P, C.c_uint16]), ("st_info", None, [P, P]),
    ("st_score", C.c_float, [P]), ("st_board", None, [P, P]), ("st_feat", None, [P, P, P]),
    ("st_pol", C.c_int, [P, C.c_uint16]), ("st_set", None, [P, C.c_char_p, C.c_int]),
    ("st_fixed", C.c_int, [P]), ("st_setup", C.c_int, [P, C.c_int, C.c_uint64]), ("st_fen", C.c_int, [P, P]),
    ("ma_home", None, [C.c_char_p]), ("ma_book", None, [P, P]), ("ma_count", None, [P]), ("ma_ask", None, [P, C.c_int, P, P, P, P]),
    ("ma_teach", None, [P, C.c_int, C.c_int, P, C.c_uint64]), ("ma_settle", C.c_int, [P, P, P, P]),
    ("ma_study", C.c_int, [P, P, C.c_int, P, C.c_uint64]),
    ("ma_verdicts", C.c_int, [P, P, P, C.c_int]), ("ma_playout", C.c_int, [P, P, P, P, C.c_int]),
]:
    f = getattr(lib, name)
    f.restype, f.argtypes = res, args


def ptr(a):
    return a.ctypes.data


def guard(f, *a):
    """f を動かす。途中で落ちたら、ほかのスレッドを待たずにすぐ終わる。
    待つと固まったまま終わらず、次の段ややり直しに進めない（2026-12-08、GPUのエラーのあと17時間止まっていた）"""
    try:
        f(*a)
    except BaseException as e:
        if isinstance(e,SystemExit) and e.code in (0,None):
            return  # argparse --help は正常終了
        print(e) if isinstance(e, SystemExit) else traceback.print_exc()
        sys.stdout.flush()
        sys.stderr.flush()
        name=os.getenv("FRONTIER_ERROR")
        if name and os.name=="nt":
            # 異常終了時に他のスレッドが残っても監督側がこの実験のJobだけを回収できる。
            import mmap
            try:
                with mmap.mmap(-1,1,tagname=name) as failed:
                    failed[0]=1
            except OSError:
                pass
        os._exit(1)


# 本物のAI（teachers/）の置き場所。KataGo は PyTorch に入っているGPU用の部品を借りる
os.environ["PATH"] = str(ROOT / ".venv" / "Lib" / "site-packages" / "torch" / "lib") + os.pathsep + os.environ["PATH"]
lib.ma_home(str(ROOT).encode("cp932"))


class State:
    """1局面。対局の進行や先生AIとのやりとりに使う。"""
    INFO = "turn stage phase mode winner reason ply first phasePly passes castle ep half".split()

    def __init__(self, start=0, rule=None, src=None):
        self.h = lib.st_new()
        if src is not None:
            lib.st_copy(self.h, src.h)
        else:
            if rule is not None:
                rule = np.ascontiguousarray(rule, dtype=np.float32)
                if rule.shape != (NRULE,):
                    raise ValueError("ルール配列の長さが不正です")
            lib.st_init(self.h, ptr(rule) if rule is not None else None, start)

    def __del__(self):
        lib.st_free(self.h)

    def copy(self):
        return State(src=self)

    def moves(self):
        out = np.empty(700, np.uint16)
        return out[: lib.st_moves(self.h, ptr(out))].copy()

    def apply(self, m):
        lib.st_apply(self.h, int(m))

    def info(self):
        o = np.empty(13, np.int32)
        lib.st_info(self.h, ptr(o))
        return dict(zip(self.INFO, o.tolist()))

    def board(self):
        b = C.create_string_buffer(65)
        lib.st_board(self.h, b)
        return b.value.decode()

    def score(self):
        return lib.st_score(self.h)

    def fen(self):
        b = C.create_string_buffer(200)
        lib.st_fen(self.h, b)
        return b.value.decode()

    def setup(self, mode, seed):
        """もうルールが変わらない、でたらめに進めた局面にする"""
        return lib.st_setup(self.h, mode, seed)

    def set(self, board, turn):
        lib.st_set(self.h, board.encode(), turn)
