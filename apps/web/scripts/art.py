"""盤・枠・駒・背景の絵を作る。python apps/web/scripts/art.py（numpy, opencv-python, pillow が必要）

案画像（images/04_latest）の「生成りと紺の大理石・金の目地・丸い厚みのある駒」を基準に描き起こしたもの。
顔アイコンだけは案画像の人物を切り出している（仮の素材）。
"""
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "apps/web/src/art"
T = 128  # 1マス
S = T * 8
GOLD_L, GOLD, GOLD_D = np.array([240, 212, 150.0]), np.array([196, 156, 90.0]), np.array([112, 80, 38.0])


def noise(h, w, fy, fx, seed):
    r = np.random.default_rng(seed).random((fy + 3, fx + 3)).astype(np.float32)
    big = cv2.resize(r, (w + 2 * w // fx, h + 2 * h // fy), interpolation=cv2.INTER_CUBIC)
    return big[:h, :w]


def fbm(h, w, f, seed, octaves=5):
    out, amp, tot = np.zeros((h, w), np.float32), 1.0, 0.0
    for o in range(octaves):
        out += amp * noise(h, w, f << o, f << o, seed + o * 17)
        tot += amp
        amp *= 0.5
    return out / tot


def norm(a):
    return np.clip((a - np.percentile(a, 1)) / (np.percentile(a, 99) - np.percentile(a, 1)), 0, 1)


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = t[..., None] if isinstance(t, np.ndarray) and t.ndim == 2 else t
    return a * (1 - t) + b * t


def cracks(h, w, cells, seed, warp):
    """石のひび。ボロノイの境界までの距離を返す"""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    x = xx / w * cells + (fbm(h, w, 5, seed + 1) - 0.5) * warp
    y = yy / w * cells + (fbm(h, w, 5, seed + 2) - 0.5) * warp
    rng = np.random.default_rng(seed)
    n = cells + 12
    jx, jy = (0.16 + 0.68 * rng.random((2, n, n))).astype(np.float32)  # 点が近すぎると模様が潰れる
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    f1, f2 = np.full((h, w), 9, np.float32), np.full((h, w), 9, np.float32)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            cx, cy = np.clip(ix + dx + 4, 0, n - 1), np.clip(iy + dy + 4, 0, n - 1)
            d = np.hypot(ix + dx + jx[cy, cx] - x, iy + dy + jy[cy, cx] - y)
            f2 = np.minimum(f2, np.maximum(d, f1))
            f1 = np.minimum(f1, d)
    return f2 - f1


def stone(n, lo, hi, vein, seed, strong, fine):
    a = norm(fbm(n, n, 6, seed))
    img = mix(np.array(lo, float), np.array(hi, float), a)
    mask = norm(fbm(n, n, 7, seed + 50))
    for cells, width, alpha in ((n // 46, 0.035, strong), (n // 22, 0.05, fine)):
        e = cracks(n, n, cells, seed + cells, 1.6)
        img = mix(img, np.array(vein, float), (1 - step(0, width, e)) * alpha * (0.15 + 0.85 * mask**1.6))
    return img


def tiles(pick, seed):
    """大きな石板から1マスずつ切り出して並べる"""
    rng = np.random.default_rng(seed)
    img = np.zeros((S, S, 3))
    for r in range(8):
        for c in range(8):
            src = pick(r, c)
            m = src.shape[0] - T
            y, x = rng.integers(0, m, 2)
            img[r * T : r * T + T, c * T : c * T + T] = src[y : y + T, x : x + T] * rng.uniform(0.95, 1.05)
    return img


def edges():
    u = (np.mgrid[0:S, 0:S][1] % T) + 0.5
    v = (np.mgrid[0:S, 0:S][0] % T) + 0.5
    return u, v, np.minimum(np.minimum(u, T - u), np.minimum(v, T - v))


def grout(img, width, gold=1.0):
    u, v, d = edges()
    img = img * (1 + 0.16 * (1 - step(width, width + 5, np.minimum(u, v))))[..., None]
    img = img * (1 - 0.26 * (1 - step(width, width + 6, np.minimum(T - u, T - v))))[..., None]
    img = img * (1 - 0.6 * (1 - step(width, width + 2.2, d)))[..., None]
    shine = norm(fbm(S, S, 9, 5))
    line = mix(GOLD_D * 1.1, GOLD_L, shine)
    return mix(img, line, (1 - step(width - 1.1, width, d)) * gold)


def star(img, cx, cy, r, light, dark, alpha=1.0):
    """八芒星の象嵌。1つの角を明暗2面に分ける"""
    k = 4
    n = int(r * 2 + 8)
    layer = Image.new("RGBA", (n * k, n * k))
    d = ImageDraw.Draw(layer)
    c = n * k / 2
    for length, inner, off in ((0.58, 0.2, np.pi / 4), (1.0, 0.17, 0)):
        for i in range(4):
            a = off + i * np.pi / 2
            tip = (c + np.sin(a) * r * length * k, c - np.cos(a) * r * length * k)
            for side, col in ((-1, light), (1, dark)):
                b = a + side * np.pi / 4
                m = (c + np.sin(b) * r * inner * k, c - np.cos(b) * r * inner * k)
                d.polygon([(c, c), tip, m], fill=tuple(int(q) for q in col) + (255,))
    a = np.asarray(layer.resize((n, n), Image.LANCZOS)).astype(float)
    y, x = int(cy - n / 2), int(cx - n / 2)
    y0, x0, y1, x1 = max(y, 0), max(x, 0), min(y + n, img.shape[0]), min(x + n, img.shape[1])
    a = a[y0 - y : y1 - y, x0 - x : x1 - x]
    t = a[..., 3] / 255 * alpha
    img[y0:y1, x0:x1, :3] = mix(img[y0:y1, x0:x1, :3], a[..., :3], t)
    if img.shape[2] == 4:
        img[y0:y1, x0:x1, 3] = np.maximum(img[y0:y1, x0:x1, 3], t * 255)


def light(img):
    yy, xx = np.mgrid[0 : img.shape[0], 0 : img.shape[1]] / img.shape[0]
    return img * (1.07 - 0.17 * np.hypot(xx - 0.35, yy - 0.28))[..., None]


def save(name, img, q=86):
    mode = "RGBA" if img.shape[2] == 4 else "RGB"
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), mode).save(OUT / name, quality=q, method=6)
    print(name, (OUT / name).stat().st_size // 1024, "KB")


def boards():
    ivory = stone(900, (222, 206, 176), (246, 238, 219), (150, 112, 62), 11, 0.6, 0.2)
    navy = stone(900, (15, 25, 48), (40, 60, 98), (222, 180, 106), 23, 0.85, 0.28)
    img = grout(tiles(lambda r, c: navy if (r + c) % 2 else ivory, 3), 1.9)
    for r, c in ((0, 0), (0, 7), (7, 0), (7, 7)):
        on_navy = (r + c) % 2
        star(img, c * T + 64, r * T + 64, 46, GOLD_L if on_navy else GOLD, GOLD_D if on_navy else (40, 56, 90), 0.85)
    save("board-chess.webp", light(img))

    green = stone(900, (10, 56, 45), (32, 102, 80), (150, 208, 170), 31, 0.3, 0.1)
    img = grout(tiles(lambda r, c: green, 4), 1.6, 0.9)
    for r in (2, 6):
        for c in (2, 6):
            star(img, c * T, r * T, 17, GOLD_L, GOLD_D)
    save("board-reversi.webp", light(img))

    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    # 柾目: 縦にまっすぐ通る細い木目
    bend = cv2.resize(noise(8, S, 2, 9, 41), (S, S), interpolation=cv2.INTER_CUBIC)
    ring = 0.5 + 0.5 * np.sin((xx * 26 + bend * 2.6 + (xx - 0.4) * yy * 1.4) * 2 * np.pi)
    fiber = cv2.resize(np.random.default_rng(6).random((26, S)).astype(np.float32), (S, S), interpolation=cv2.INTER_CUBIC)
    img = mix(np.array([176, 122, 66.0]), np.array([226, 178, 112.0]), np.clip(0.62 * ring**0.6 + 0.4 * fiber, 0, 1))
    dist = lambda a: np.abs((a * S) % T - T / 2)
    inside = lambda a: (a * S > T / 2 - 2) & (a * S < S - T / 2 + 2)
    for o, w, col, al in ((1.9, 1.6, (250, 218, 156), 0.55), (0, 2.0, (44, 26, 12), 0.92)):
        sh = o / S
        line = np.maximum((1 - step(w - 1, w, dist(xx - sh))) * inside(yy), (1 - step(w - 1, w, dist(yy - sh))) * inside(xx))
        img = mix(img, np.array(col, float), line * al)
    for r in (2, 5):
        for c in (2, 5):
            d = np.hypot(xx * S - (c + 0.5) * T, yy * S - (r + 0.5) * T)
            img = mix(img, np.array([44, 26, 12.0]), 1 - step(7, 8.2, d))
    save("board-go.webp", light(img))

    # 枠: 紺の大理石に金の二重線。四隅と各辺の中央に星
    F = 24
    n = S + 2 * F
    img = np.dstack([stone(n, (12, 20, 40), (30, 46, 78), (222, 180, 106), 61, 0.8, 0.2), np.full((n, n), 255.0)])
    yy, xx = np.mgrid[0:n, 0:n] + 0.5
    d = np.minimum(np.minimum(xx, n - xx), np.minimum(yy, n - yy))
    tone = mix(GOLD_D, GOLD_L, np.clip(1.1 - (xx + yy) / n * 0.6 + 0.25 * (norm(fbm(n, n, 8, 9)) - 0.5), 0, 1))
    for a, b in ((0, 4.5), (F - 5, F)):
        img[..., :3] = mix(img[..., :3], tone, step(a - 0.6, a + 0.6, d) * (1 - step(b - 0.6, b + 0.6, d)))
    img[..., :3] *= (1 - 0.5 * np.exp(-(((d - 7) / 2.2) ** 2)))[..., None]
    img[..., 3] = 255 * (1 - step(F - 0.6, F + 0.6, d))
    for y in (F * 0.62, n - F * 0.62):
        for x in (F * 0.62, n - F * 0.62):
            star(img, x, y, 30, GOLD_L, GOLD_D)
    for x, y in ((n / 2, F / 2), (n / 2, n - F / 2), (F / 2, n / 2), (n - F / 2, n / 2)):
        star(img, x, y, 16, GOLD_L, GOLD_D)
    save("frame.webp", img, 88)


def disc(name, white):
    n, k = 256, 2
    N = n * k
    yy, xx = (np.mgrid[0:N, 0:N] + 0.5) / k
    R, cx, top, base = 112.0, 128.0, 117.0, 133.0
    aa = lambda d: 1 - step(-0.6, 0.6, d)
    out = np.zeros((N, N, 4))
    sh = np.hypot(xx - cx - 3, yy - base - 3)
    out[..., 3] = 150 * (1 - step(R - 10, R + 11, sh))
    # 側面（円柱の見えている下側）
    side = np.maximum(aa(np.hypot(xx - cx, yy - base) - R), ((yy > top) & (yy < base) & (np.abs(xx - cx) < R)) * 1.0)
    ang = np.clip((xx - cx) / R, -1, 1)
    gloss = 0.5 + 0.5 * np.cos((ang + 0.35) * 3.4)
    wall = mix(np.array([150, 124, 78.0]), np.array([250, 238, 210.0]), gloss) if white else mix(GOLD_D * 0.75, GOLD_L, gloss**1.4)
    low = step(R - 5, R - 1, np.hypot(xx - cx, yy - base))
    wall = wall * (1 - 0.45 * low)[..., None]
    out[..., :3] = mix(out[..., :3], wall, side)
    out[..., 3] = np.maximum(out[..., 3], 255 * side)
    # 上面
    dx, dy = xx - cx, yy - top
    r = np.hypot(dx, dy)
    face = aa(r - R)
    e = R - r
    tilt = 1 - step(0, 15, e)
    lit = (-dx * 0.55 - dy * 0.83) / np.maximum(r, 1)
    if white:
        col = mix(np.array([240, 233, 218.0]), np.array([255, 252, 245.0]), np.exp(-(((dx + 35) / 70) ** 2) - ((dy + 45) / 55) ** 2))
        col = col * (1 + tilt * lit * 0.13 - 0.05 * tilt)[..., None]
        col = col * (1 - 0.1 * np.exp(-(((e - 17) / 2.2) ** 2)) * np.clip(0.5 + lit, 0, 1))[..., None]
    else:
        col = mix(np.array([17, 18, 22.0]), np.array([58, 60, 70.0]), np.exp(-(((dx + 30) / 75) ** 2) - ((dy + 60) / 42) ** 2))
        col = col + (tilt * np.clip(lit, 0, 1) ** 1.6 * 105)[..., None]
        col = col * (1 - 0.35 * np.exp(-(((e - 17) / 2.2) ** 2)))[..., None]
        col = mix(col, mix(GOLD_D, GOLD_L, np.clip(0.5 - lit * 0.5, 0, 1)), (1 - step(1.6, 3.2, e)) * 0.85)
    out[..., :3] = mix(out[..., :3], col, face)
    out[..., 3] = np.maximum(out[..., 3], 255 * face)
    a = out[..., 3:] / 255
    small = cv2.resize(np.dstack([out[..., :3] * a, out[..., 3]]), (n, n), interpolation=cv2.INTER_AREA)
    small[..., :3] /= np.maximum(small[..., 3:] / 255, 1e-3)
    save(name, small, 90)


def background():
    h, w = 1000, 560
    f = fbm(h, h, 5, 71)[:, :w]
    img = mix(np.array([7, 12, 25.0]), np.array([21, 34, 62.0]), norm(f))
    e = cracks(h, h, 9, 77, 2.0)[:, :w]
    img = mix(img, np.array([168, 134, 78.0]), (1 - step(0, 0.02, e)) * 0.2 * norm(fbm(h, h, 4, 80)[:, :w]) ** 2)
    yy, xx = np.mgrid[0:h, 0:w]
    img = img * (1.12 - 0.75 * np.hypot((xx / w - 0.5) * 0.9, yy / h - 0.42))[..., None]
    save("bg.webp", img, 96)


def faces():
    for name, f, (x, y, r) in (
        ("astra", "02_desktop/02_sky_arena.png", (365, 122, 108)),
        ("noir", "02_desktop/02_sky_arena.png", (1302, 130, 108)),
        ("auralis", "03_mobile/04_modern.png", (148, 152, 74)),
        ("kaelhar", "03_mobile/04_modern.png", (163, 1322, 78)),
        ("luna", "02_desktop/01_warm_lounge.png", (126, 178, 54)),
        ("kai", "02_desktop/01_warm_lounge.png", (1544, 176, 54)),
    ):
        im = Image.open(ROOT / "images" / f).convert("RGB").crop((x - r, y - r, x + r, y + r)).resize((168, 168), Image.LANCZOS)
        im.save(OUT / f"face-{name}.webp", quality=88, method=6)


boards()
disc("disc-w.webp", True)
disc("disc-b.webp", False)
background()
faces()
