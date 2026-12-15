"""WDDM の他の計算プロセスがGPUを離した後、残った待機状態を調べる。"""
import ctypes as C
from ctypes import wintypes as W
import re


class Raw(C.Structure):
    _fields_=[("status",W.DWORD),("time",W.FILETIME),("value",C.c_longlong),
              ("other",C.c_longlong),("multi",W.DWORD)]


class Item(C.Structure):
    _fields_=[("name",C.c_wchar_p),("raw",Raw)]


def require(code):
    if code!=0:raise OSError("GPUカウンタを読めません",hex(code&0xffffffff))


class Query:
    """プロセスID別に、読み取り専用の2カウンタをまとめる。"""
    def __init__(self):
        self.dll=C.WinDLL("pdh")
        self.query=C.c_void_p()
        self.counters=[]
        require(self.dll.PdhOpenQueryW(None,0,C.byref(self.query)))
        try:
            for counter in (r"\GPU Process Memory(*)\Total Committed",r"\GPU Engine(*)\Running Time"):
                handle=C.c_void_p()
                require(self.dll.PdhAddEnglishCounterW(self.query,C.c_wchar_p(counter),0,C.byref(handle)))
                self.counters.append(handle)
        except BaseException:
            self.close()
            raise

    def close(self):
        if self.query:
            self.dll.PdhCloseQuery(self.query)
            self.query=None

    def read(self,counter,pids):
        size,count=W.DWORD(),W.DWORD()
        fn=self.dll.PdhGetRawCounterArrayW
        result=fn(counter,C.byref(size),C.byref(count),None)
        if result&0xffffffff!=0x800007d2 or not 0<size.value<128*1024*1024:
            raise OSError("GPUカウンタの大きさ")
        buf=C.create_string_buffer(size.value)
        require(fn(counter,C.byref(size),C.byref(count),buf))
        if count.value*C.sizeof(Item)>size.value:raise OSError("GPUカウンタの件数")
        out={}
        for r in (Item*count.value).from_buffer(buf):
            m=re.match(r"pid_(\d+)_",r.name or "")
            if not m or int(m[1]) not in pids:continue
            if r.raw.status not in (0,1) or r.raw.value<0:raise OSError("GPUカウンタの値")
            pid=int(m[1])
            out.setdefault(pid,{})[r.name]=int(r.raw.value)
        return out

    def sample(self,pids):
        require(self.dll.PdhCollectQueryData(self.query))
        memory,engines=[self.read(c,pids) for c in self.counters]
        return {pid:(sum(memory[pid].values()),engines[pid]) for pid in pids
                if pid in memory and pid in engines}


class Standby:
    """90秒全エンジンに変動なし、メモリ増加なし。情報の不足時は譲る。"""
    def __init__(self):
        self.previous={}

    def observe(self,now,stats):
        live={}
        idle=[]
        for pid,(size,loads) in stats.items():
            if not 0<size<=8*1024**3 or not loads:continue
            prev=self.previous.get(pid)
            start=now
            if prev and 0<now-prev[1]<=15 and loads==prev[2] and size<=prev[3]:
                start=prev[0]
            if now-start>=90:idle.append(pid)
            live[pid]=start,now,loads,size
        self.previous=live
        return sorted(idle)
