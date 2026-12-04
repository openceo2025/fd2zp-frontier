"""C++ のエンジンを engine.dll にする。Visual Studio Build Tools を使う。"""
import hashlib, pathlib, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
VS = pathlib.Path(r"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC")


def build():
    src = ROOT / "engine" / "api.cpp"
    files = sorted((ROOT / "engine").glob("*.?pp"))
    h = hashlib.md5(b"".join(p.read_bytes() for p in files)).hexdigest()[:8]
    out = ROOT / "engine" / f"engine-{h}.dll"  # 中身ごとに別の名前にして、動いている学習のじゃまをしない
    if out.exists():
        return out
    for p in (ROOT / "engine").glob("engine*.*"):
        try:
            p.unlink()
        except OSError:
            pass  # ほかで使用中
    bat = VS / "Auxiliary" / "Build" / "vcvars64.bat"
    cmd = (f'"{bat}" >nul && cl /nologo /std:c++20 /O2 /Ob3 /fp:fast /EHsc /MD /utf-8 /arch:AVX2 /wd4200 '
           f'/LD "{src}" /Fe:"{out}" /Fo:"{out.with_suffix(".obj")}"')
    r = subprocess.run(f'cmd /s /c "{cmd}"', capture_output=True, text=True, encoding="cp932", errors="replace")
    if r.returncode:
        sys.exit(r.stdout + r.stderr)
    return out


if __name__ == "__main__":
    print(build())
