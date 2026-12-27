"""サービス候補の固定対局表。結果を見る前に候補、選抜順、乱数の範囲を決める。"""
from dataclasses import dataclass, asdict
import hashlib
import json
from pathlib import Path
from .cup import ALL, TABLE

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT/"data"/"service-300k"
GAMES = ROOT/"data"/"arena"
REPORT = ROOT/"reports"/"service-300k"
SELF = ("0-0","1-1","2-2","3-3")
SEED_B = "lab/seed-b/s010"
POLICIES = (0,1,3,4)    # 自由、宣言機会に必ず、31手未満は温存、最後まで使わない
# 応答15の周辺。12条件それぞれで特例なし／あり、ほかの数値は変えない。
OPTIONS = {
    "base":{}, "wait11":{"hold2":11}, "wait19":{"hold2":19}, "wait23":{"hold2":23},
    "king6":{"crown":6}, "king10":{"crown":10}, "flip3":{"spark":3}, "flip5":{"spark":5},
    "komi15":{"komi":1.5}, "komi35":{"komi":3.5}, "entry4":{"safe":5}, "entry6":{"safe":7},
}
BASELINE = "base-ordinary"
CHECK = "base-check"
TEACHERS = ("teachers/stockfish/fairy-stockfish.exe", "teachers/edax/app/wEdax-x86-64-v3.exe",
            "teachers/edax/app/data/eval.dat", "teachers/katago/cuda/katago.exe",
            "teachers/katago/net9x9.bin.gz", "engine/katago.cfg", "engine/frontier.ini")
SOURCES = ("arena","service_plan","service_eval","core","play","reply_build","net","graph_reads",
           "balance","precision","cup","contrast","edition","build","window_build","even_build")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


def write(path, data, *, freeze=False):
    txt = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if freeze and path.exists():
        if path.read_text(encoding="utf8") != txt:
            raise ValueError(f"実験条件または成績が保存時と異なります {path.name}")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    tmp.write_text(txt, encoding="utf8")
    tmp.replace(path)


def variants():
    base = read(GAMES/"frozen.json")["reply15f4"]
    return {name+"-"+kind:{**base, **delta, **({"check_reply":True} if kind=="check" else {})}
            for name,delta in OPTIONS.items() for kind in ("ordinary","check")}


@dataclass(frozen=True)
class Stage:
    name: str
    pool: str
    k: int
    groups: tuple
    n: int
    sims: int
    seed: int
    chunk: int
    piece: int
    nets: tuple = ALL

    @property
    def tag(self):
        return "service-"+self.name

    @property
    def games(self):
        return self.k * len(self.groups) * self.n * 3

    @property
    def choice(self):
        return BASE/(self.pool+".json")

    def args(self):
        args = ["frontier.arena",self.tag,"--variants",str(self.choice.relative_to(ROOT)),
                "--nets", *self.nets, "--groups",",".join(self.groups),
                "--n",str(self.n),"--sims",str(self.sims),"--seed",str(self.seed),
                "--chunk",str(self.chunk),"--piece",str(self.piece),"--full-reads","--paired-variants"]
        if self.name in ("special","single"):
            args += ["--no-pro","--consult","0","--noise-plies","12"]
        if self.name=="special":
            args.append("--domains")
        elif self.name=="policy":
            args.extend(["--policies",*map(str,POLICIES)])
        return args

    def blocks(self):
        # 端数のない、同数の開始・席。arena.batches の出力を別計算で照合。
        size = min(self.k*3*self.n, self.chunk)
        if self.k*3*self.n % size or size % (self.k*6) or size % self.piece or self.piece%(self.k*6):
            raise ValueError("割付を均等に分けられません")
        count = self.k*3*self.n//size
        for q,g in enumerate(self.groups):
            for i in range(count):
                file = g+"-000"+(f"-{i:02}" if count>1 else "")+".npz"
                yield file,(g,size//(self.k*3),self.seed+q*100003+i*10000*1009)

    def specs(self):
        return {**asdict(self), "games":self.games, "command":self.args()}

    def progress(self):
        folder = GAMES/self.tag
        blocks = dict(self.blocks())
        if {p.name for p in folder.glob("*.npz")} - blocks.keys():
            raise ValueError(f"{self.tag} 計画外のファイルがあります")
        if (folder/"subsets.json").exists():
            raise ValueError("この試験は追加の再分割を使いません")
        done = cached = 0
        for name,(_,n,_) in blocks.items():
            block = folder/name
            if block.exists():
                done += 3*n*self.k
            elif 3*n*self.k>self.piece:
                per = self.piece//(3*self.k)
                for offset in range(0,3*n*self.k,self.piece):
                    part=folder/"pieces"/f"{block.stem}-{offset}-{per}.npz"
                    if part.exists():
                        cached += self.piece
        return done,cached


# 300,000 局。予選・準決勝・確認は開始ごと同数。3・64・256 の再測定前に一案を固定。
STAGES = (
    Stage("scan3","scan",24,SELF,120,3,12810523,2880,1440),
    Stage("scan16","scan",24,SELF,400,16,13820571,2880,1440),
    Stage("semi48","six",6,TABLE,200,48,14830589,1800,900),
    Stage("final3","one",1,TABLE,800,3,15940607,2400,1200),
    Stage("final64","one",1,TABLE,1200,64,17050629,1800,900),
    Stage("single","alone",1,("0-1",),1800,16,18950641,1800,900,(ALL[0],SEED_B)),
    Stage("special","one",1,("0-1","0-2","1-2"),1800,16,19750653,1800,900,(SEED_B,ALL[0])),
    Stage("policy","one",16,("2-2","3-3"),90,16,21340669,1440,1440),
    Stage("final256","one",1,TABLE,800,256,22350697,1200,600),
)
BY_NAME = {s.name:s for s in STAGES}


def validate():
    if len(BY_NAME)!=len(STAGES) or sum(s.games for s in STAGES)!=300000:
        raise ValueError("対局総数")
    residues = set()
    for s in STAGES:
        if s.n%2: raise ValueError(s.name+" 先後が不均等")
        for _,(_,_,seed) in s.blocks():
            key = seed%0x1234567
            if key in residues:
                raise ValueError("試験間の乱数重複")
            residues.add(key)


def inputs():
    from .reply_build import headers
    folder = headers()
    files = [ROOT/p for p in TEACHERS] + [ROOT/"models"/(n+".pt") for n in (*ALL,SEED_B)]
    files += [ROOT/"frontier"/(k+".py") for k in SOURCES] + [ROOT/"proof/service_replay.cpp"]
    files += sorted(folder.glob("*.?pp"))
    return {p.relative_to(ROOT).as_posix():sha(p) for p in files}


def setup():
    validate()
    scan = variants()
    if len(scan)!=24 or len({json.dumps(v,sort_keys=True) for v in scan.values()})!=24:
        raise ValueError("案の重複")
    write(BASE/"scan.json",scan,freeze=True)
    single = dict(scan[BASELINE],hold2=0,limit2=35,crown=0,spark=0,response=0,changes=0)
    write(BASE/"alone.json",dict(single=single),freeze=True)
    write(REPORT/"protocol.json",dict(stages=[s.specs() for s in STAGES],rules=scan,single=single,
          hashes=inputs(),total=sum(s.games for s in STAGES)),freeze=True)
