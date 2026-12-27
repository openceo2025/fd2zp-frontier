"""Webの版の値をAI用の辞書にする。対人対局と照合テストで同じ変換を使う。"""
from .space import NOW


def edition(name=None):
    """配布用の問題を作るときは別の設定を手で転記せず、Webの定数を読む。"""
    import json
    from pathlib import Path
    import subprocess
    js="import {BETA,TRIALS} from './packages/engine/src/edition.ts'; console.log(JSON.stringify([BETA.id,TRIALS]))"
    raw=subprocess.check_output(["node","--experimental-strip-types","--input-type=module","-e",js],
                                cwd=Path(__file__).resolve().parents[2],text=True,timeout=15)
    latest,versions=json.loads(raw)
    key=name if name is not None else latest
    if key not in versions or versions[key]["id"]!=key:
        raise ValueError("公開した試験版の識別子を指定してください")
    return versions[key]


def current():
    return game_rules(edition())


def game_rules(version):
    if not version:
        return dict(NOW)
    return dict(NOW,limit2=0,crown=version["chessMinimum"],nocheck=int(version["bothSafe"]),
                hold1=version.get("firstFrom",0),hold2=version["secondFrom"],safe=version["reversiPoints"]+1,
                komi=version["komi"],spark=version.get("earlyFlip",0),heirs=int(version.get("natural",False)),
                response=version.get("earlyResponse",0),
                **({"check_reply":True} if version.get("checkReply") else {}),
                **({"counter":version["counter"]} if "counter" in version else {}),
                **({"even_from":version["evenFrom"]} if "evenFrom" in version else {}))
