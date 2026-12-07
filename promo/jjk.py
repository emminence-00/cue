#!/usr/bin/env python3
"""Cue promo — a JJK-styled cut that shows the editor doing real work.

Visuals: character renders (AniList / JJK Wiki), hand-built motion graphics.
Product: real screenshots of a live Cue session. The camera auto-fits the exact
panel a beat is talking about, so the highlight always lands on the UI.

    python3 promo/jjk.py              # encode promo/jjk-edit.mp4
    python3 promo/jjk.py --preview 12 # dump stills, no encode
"""

import math
import os
import random
import subprocess
import sys
import wave

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.abspath(__file__))
W, H = 1920, 1080
FPS = 30
TOTAL = 29.4
NFRAMES = int(round(TOTAL * FPS))

# Music grid — track from the app's own music library API
# ("La La La song (Electronic beat time and dream sequence)" — Lorenzo's Music,
# CC BY-SA 3.0, via Openverse/Jamendo). All cuts snap to detected onsets.
MUSIC_FILE = os.path.join(ROOT, "work", "track_long.mp3")
MUSIC_START = 9.0   # onset at ~8.951s — first cut lands on the beat

# ── beat-synced timeline (each cut lands on a detected onset) ──────────────
def _detect_onsets(path):
    import subprocess
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-i", path, "-ac", "1", "-ar", "22050", os.path.join(ROOT, "work", "_onset.wav"),
    ], check=True)
    w = wave.open(os.path.join(ROOT, "work", "_onset.wav"))
    sr = w.getframerate(); n = w.getnframes()
    x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32) / 32768
    w.close()
    win, hop = 1024, 256
    nw = (len(x) - win) // hop
    spec = []
    for i in range(nw):
        seg = x[i * hop:i * hop + win] * np.hanning(win)
        spec.append(np.abs(np.fft.rfft(seg)))
    spec = np.array(spec)
    flux = np.sqrt(np.mean((np.maximum(spec[1:] - spec[:-1], 0)) ** 2, axis=1))
    flux = np.convolve(flux, np.ones(5) / 5, mode="same")
    thr = flux.mean() + 1.3 * flux.std()
    peaks = [i for i in range(1, len(flux) - 1)
             if flux[i] > thr and flux[i] >= flux[i - 1] and flux[i] >= flux[i + 1]]
    return np.array([i * hop / sr for i in peaks])

_ONSETS = _detect_onsets(MUSIC_FILE)


def snap_to_beat(video_t):
    """Snap a video-relative time to the nearest audio onset (offset by MUSIC_START)."""
    audio_t = MUSIC_START + video_t
    if len(_ONSETS) == 0:
        return video_t
    idx = int(np.argmin(np.abs(_ONSETS - audio_t)))
    snapped = float(_ONSETS[idx] - MUSIC_START)
    return max(0.0, snapped)


# timeline anchors — each is snapped to the nearest onset
STAMP_END = snap_to_beat(0.7)
CARD0 = snap_to_beat(0.7)
FEAT0 = snap_to_beat(3.4)
CARD_D = (FEAT0 - CARD0) / 3.0          # 3 cards fill stamp→features
FEAT_N = 8
MONTAGE0 = snap_to_beat(23.4)
FEAT_D = (MONTAGE0 - FEAT0) / FEAT_N   # 8 features fill features→montage
MONTAGE1 = snap_to_beat(25.4)
JU0 = MONTAGE1
JU1 = snap_to_beat(26.4)
CUE0 = JU1
CUE1 = snap_to_beat(27.4)
MAKE0 = CUE1
MAKE1 = snap_to_beat(28.4)
REPO0 = MAKE1
TOTAL = 29.4
NFRAMES = int(round(TOTAL * FPS))

# ── fonts ──────────────────────────────────────────────────────────────────
GEIST = os.path.join(ROOT, "..", "node_modules", "geist", "dist", "fonts", "geist-sans")
MONO = os.path.join(ROOT, "..", "node_modules", "geist", "dist", "fonts", "geist-mono")
KANJI_PATH = "/System/Library/Fonts/Hiragino Sans GB.ttc"
KANJI_INDEX = 2

_cache = {}


def font(path, size, index=0):
    key = (path, size, index)
    if key not in _cache:
        _cache[key] = ImageFont.truetype(path, size, index=index)
    return _cache[key]


def sans(size, weight="Regular"):
    return font(os.path.join(GEIST, f"Geist-{weight}.ttf"), size)


def mono(size, weight="Medium"):
    return font(os.path.join(MONO, f"GeistMono-{weight}.ttf"), size)


def kanji(size):
    return font(KANJI_PATH, size, KANJI_INDEX)


def tw(d, text, f, tracking=0):
    if not text:
        return 0
    w = d.textlength(text, font=f)
    return w + tracking * max(0, len(text) - 1)


def draw_tracked(d, pos, text, f, fill, tracking=0, anchor="ls"):
    x, y = pos
    for ch in text:
        d.text((x, y), ch, font=f, fill=fill, anchor=anchor)
        x += d.textlength(ch, font=f) + tracking


def wrap(d, text, f, maxw):
    words, lines, cur = text.split(), [], ""
    for word in words:
        test = (cur + " " + word).strip()
        if d.textlength(test, font=f) <= maxw or not cur:
            cur = test
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines


def clamp01(v):
    return max(0.0, min(1.0, v))


def ease_out(v):
    v = clamp01(v)
    return 1 - (1 - v) ** 3


# ── assets ─────────────────────────────────────────────────────────────────
def load_shot(name):
    p = os.path.join(ROOT, "shots3", name + ".png")
    if not os.path.exists(p):
        p = os.path.join(ROOT, "shots", name + ".png")
    im = Image.open(p).convert("RGB")
    return im.resize((1440, 900), Image.Resampling.LANCZOS)


def load_char(name, height=1500):
    p = os.path.join(ROOT, "jjk", name + ".png")
    im = Image.open(p).convert("RGBA")
    bb = im.getbbox()
    if bb:
        im = im.crop(bb)
    s = height / im.height
    return im.resize((max(1, int(im.width * s)), height), Image.Resampling.LANCZOS)


def grade_char(im):
    """Push a render toward the cursed-red palette without losing the face."""
    r, g, b, a = im.split()
    rgb = Image.merge("RGB", (r, g, b))
    rgb = ImageEnhance.Contrast(rgb).enhance(1.22)
    rgb = ImageEnhance.Color(rgb).enhance(0.9)
    tint = Image.new("RGB", rgb.size, (150, 22, 30))
    mul = ImageChops.multiply(rgb, tint)
    out = Image.blend(rgb, mul, 0.28)
    out = ImageEnhance.Brightness(out).enhance(0.92)
    out.putalpha(a)
    return out


def char_glow(im):
    a = im.split()[-1]
    sil = Image.new("L", im.size, 0)
    sil.paste(a, (0, 0))
    sil = sil.filter(ImageFilter.GaussianBlur(34))
    glow = Image.new("RGBA", im.size, (255, 22, 44, 0))
    glow.putalpha(sil.point(lambda v: int(v * 0.85)))
    return glow


SHOTS = {
    "editor": load_shot("editor"),
    "assistant": load_shot("assistant"),
    "style": load_shot("style"),
    "brief": load_shot("brief"),
    "music": load_shot("music"),
    "voice": load_shot("voice"),
    "captions": load_shot("captions"),
    "aimedia": load_shot("aimedia"),
    "export": load_shot("export"),
}

CHARS = {
    "gojo": grade_char(load_char("gojo", 1480)),
    "sukuna": grade_char(load_char("sukuna", 1480)),
    "yuji": grade_char(load_char("yuji_big", 1480)),
    "megumi": grade_char(load_char("megumi_big", 1480)),
    "nobara": grade_char(load_char("nobara_big", 1480)),
}
GLOWS = {k: char_glow(v) for k, v in CHARS.items()}

# ── cached overlays ────────────────────────────────────────────────────────
def make_vignette():
    m = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(m)
    d.ellipse((-W * 0.35, -H * 0.45, W * 1.35, H * 1.45), fill=255)
    m = m.filter(ImageFilter.GaussianBlur(240))
    out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    out.putalpha(ImageChops.invert(m).point(lambda v: int(v * 0.92)))
    return out


VIGNETTE = make_vignette()


def make_scanlines():
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for y in range(0, H, 3):
        d.line([(0, y), (W, y)], fill=(0, 0, 0, 46 if (y // 3) % 2 else 22))
    return im


SCAN = make_scanlines()


def make_halftone():
    t = Image.new("RGBA", (18, 18), (0, 0, 0, 0))
    d = ImageDraw.Draw(t)
    d.ellipse((4, 4, 13, 13), fill=(255, 34, 52, 255))
    tile = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for y in range(0, H, 18):
        for x in range(0, W, 18):
            tile.paste(t, (x, y), t)
    tile.putalpha(tile.split()[-1].point(lambda v: int(v * 0.16)))
    return tile


HALFTONE = make_halftone()


def make_bottom_fade():
    grad = Image.new("L", (1, H), 0)
    for yy in range(H):
        grad.putpixel((0, yy), int(255 * max(0, (yy - H * 0.55) / (H * 0.45)) ** 1.6))
    grad = grad.resize((W, H))
    dark = Image.new("RGBA", (W, H), (4, 3, 4, 255))
    dark.putalpha(grad.point(lambda v: int(v * 0.86)))
    return dark


BOTTOM_FADE = make_bottom_fade()


def make_speedlines(seed=7):
    rnd = random.Random(seed)
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx, cy = W * 0.62, H * 0.5
    for _ in range(150):
        a = rnd.uniform(0, math.tau)
        r0 = rnd.uniform(460, 720)
        r1 = r0 + rnd.uniform(380, 1050)
        w = rnd.choice([1, 1, 1, 2, 3])
        col = rnd.choice([(255, 255, 255), (255, 60, 72), (255, 40, 60)])
        alpha = rnd.randint(24, 92)
        d.line(
            [(cx + math.cos(a) * r0, cy + math.sin(a) * r0),
             (cx + math.cos(a) * r1, cy + math.sin(a) * r1)],
            fill=col + (alpha,), width=w,
        )
    return im.filter(ImageFilter.GaussianBlur(0.6))


SPEED = [make_speedlines(s) for s in (3, 11, 29)]
SPEED_DIM = []
for _s in SPEED:
    _c = _s.copy()
    _c.putalpha(_c.split()[-1].point(lambda v: int(v * 0.55)))
    SPEED_DIM.append(_c)


def make_grain_frames(n=5):
    frames = []
    rnd = random.Random(4)
    for k in range(n):
        raw = bytes(rnd.randrange(0, 256) for _ in range(240 * 135))
        g = Image.frombytes("L", (240, 135), raw).resize((W, H), Image.Resampling.BILINEAR)
        g = ImageEnhance.Brightness(g).enhance(0.55)
        frame = g.convert("RGBA")
        frame.putalpha(30 if k % 2 == 0 else 22)
        frames.append(frame)
    return frames


GRAIN = make_grain_frames()

SHEEN = Image.new("RGBA", (1220, 120), (255, 255, 255, 0))
_sd = ImageDraw.Draw(SHEEN)
for _i in range(120):
    _sd.line([(0, _i), (1220, _i)], fill=(255, 60, 80, int(26 * (1 - abs(_i - 60) / 60))))

# embers
_rnd = random.Random(12)
PARTICLES = [(_rnd.uniform(0, W), _rnd.uniform(0, H), _rnd.uniform(30, 120),
              _rnd.uniform(1.5, 4.5), _rnd.uniform(0, math.tau)) for _ in range(46)]


def draw_particles(frame, t, alpha=90, big=False):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for (x0, y0, sp, sz, ph) in PARTICLES:
        y = (y0 - t * sp) % (H + 90) - 45
        x = x0 + math.sin(t * 0.7 + ph) * 26
        a = int(alpha * (0.35 + 0.65 * (0.5 + 0.5 * math.sin(t * 2.1 + ph))))
        s = sz * (1.7 if big else 1.0)
        d.ellipse((x, y, x + s, y + s * 2.2), fill=(255, 74, 86, a))
    frame.alpha_composite(layer)


def glow_sprite(color, size):
    key = ("glow", color, size)
    if key in _cache:
        return _cache[key]
    s = size * 2
    g = Image.radial_gradient("L").resize((s, s), Image.Resampling.BILINEAR)
    g = ImageChops.invert(g)
    out = Image.new("RGBA", (s, s), color + (0,))
    out.putalpha(g.point(lambda v: int(v * 0.9)))
    _cache[key] = out
    return out


# ── background helpers ─────────────────────────────────────────────────────
_bg_cache = {}


def red_glow_bg(strength=1.0, cx=0.66, cy=0.46, radius=1.0):
    key = ("bg", strength, cx, cy, radius)
    if key in _bg_cache:
        return _bg_cache[key]
    bg = Image.new("RGB", (W, H), (6, 4, 5))
    g = glow_sprite((150, 12, 26), int(W * 0.85 * radius))
    gx, gy = int(W * cx - g.width / 2), int(H * cy - g.height / 2)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    layer.paste(g, (gx, gy), g)
    bg = Image.alpha_composite(bg.convert("RGBA"), layer).convert("RGB")
    bg = ImageEnhance.Brightness(bg).enhance(strength)
    bg = Image.blend(bg, Image.new("RGB", (W, H), (4, 3, 4)), 0.28)
    frame = bg.convert("RGBA")
    frame.alpha_composite(HALFTONE, (0, 0))
    _bg_cache[key] = frame
    return frame


POST = None


def _post():
    global POST
    if POST is None:
        base = Image.alpha_composite(SCAN, VIGNETTE)
        POST = [Image.alpha_composite(base, g) for g in GRAIN]
    return POST


def finish(frame, t, flash=0.0):
    f = frame.convert("RGBA")
    f = Image.alpha_composite(f, _post()[int(t * FPS) % len(GRAIN)])
    if flash > 0:
        f = Image.alpha_composite(f, Image.new("RGBA", (W, H), (255, 255, 255, int(255 * flash))))
    return f.convert("RGB")


def tracked_text_layer(text, f, fill, tracking, anchor="ls"):
    key = ("ttl", text, f.path, f.size, f.index, fill, tracking, anchor)
    if key in _cache:
        return _cache[key]
    pad = 40
    w = int(tw(ImageDraw.Draw(Image.new("RGB", (8, 8))), text, f, tracking)) + pad * 2
    h = f.size * 2 + pad * 2
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    draw_tracked(d, (pad, pad + f.size), text, f, fill, tracking, anchor="ls")
    _cache[key] = im
    return im


def char_scaled(char, h):
    hb = int(round(h / 20.0)) * 20
    key = ("csc", char, hb)
    if key in _cache:
        return _cache[key]
    src = CHARS[char]
    s = hb / src.height
    out = src.resize((max(1, int(src.width * s)), hb), Image.Resampling.LANCZOS)
    gl = GLOWS[char].resize((out.width, out.height), Image.Resampling.LANCZOS)
    r, g, b, a = out.split()
    soft = a.point(lambda v: int(v * 0.35))
    red = Image.merge("RGBA", (r, Image.new("L", out.size, 0), Image.new("L", out.size, 0), soft))
    blue = Image.merge("RGBA", (Image.new("L", out.size, 0), Image.new("L", out.size, 0), b, soft))
    _cache[key] = (out, gl, red, blue)
    return _cache[key]


def char_dim(char):
    key = ("cdim", char)
    if key in _cache:
        return _cache[key]
    c, _g, _r, _b = char_scaled(char, int(H * 0.88))
    c = c.copy()
    c.putalpha(c.split()[-1].point(lambda v: int(v * 0.30)))
    _cache[key] = c
    return c


def paste_center(base, im, cx, cy, alpha=255):
    if alpha < 255:
        im = im.copy()
        im.putalpha(im.split()[-1].point(lambda v: int(v * alpha / 255)))
    base.alpha_composite(im, (int(cx - im.width / 2), int(cy - im.height / 2)))


def draw_kinetic(d, x, y, text, f, fill, t, delay=0.05, stagger=0.012, span=0.24, rise=26):
    """Per-letter rise — the name builds in instead of pasting on."""
    cx = x
    for i, ch in enumerate(text):
        q = clamp01((t - delay - i * stagger) / span)
        e = ease_out(q)
        d.text((cx, y + (1 - e) * rise), ch, font=f, fill=fill + (int(255 * e),), anchor="ls")
        cx += d.textlength(ch, font=f)


def hud_corners(d, x0, y0, x1, y1, col, ln=40, w=2):
    for (x, y, dx, dy) in [(x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)]:
        d.line([(x, y), (x + dx * ln, y)], fill=col, width=w)
        d.line([(x, y), (x, y + dy * ln)], fill=col, width=w)


def dashed(d, x0, y0, x1, y1, col, dash=18, gap=12, offset=0, width=3):
    horiz = abs(y1 - y0) < abs(x1 - x0)
    if horiz:
        x = x0 - (offset % (dash + gap))
        while x < x1:
            d.line([(max(x0, x), y0), (min(x1, x + dash), y0)], fill=col, width=width)
            x += dash + gap
    else:
        y = y0 - (offset % (dash + gap))
        while y < y1:
            d.line([(x0, max(y0, y)), (x0, min(y1, y + dash))], fill=col, width=width)
            y += dash + gap


def onoma(frame, t, word, seed=0):
    """A katakana impact word that pops on the cut."""
    q = clamp01(t / 0.24)
    if q >= 1:
        return
    a = int(235 * (1 - q) ** 1.4)
    sz = kanji(132)
    layer = tracked_text_layer(word, sz, (255, 62, 78, 255), 2)
    layer = layer.copy()
    layer.putalpha(layer.split()[-1].point(lambda v: int(v * a / 255)))
    x = 1420 + (seed % 3) * 40
    y = 22 - int(q * 34)
    frame.alpha_composite(layer, (x, y))


# ── camera ─────────────────────────────────────────────────────────────────
def fit_camera(shot, spot, fill=0.94, drift=0.0):
    """Pick a zoom/focus that puts the whole target inside the panel."""
    sw, sh = shot.size
    sx0, sy0, sx1, sy1 = spot
    bw = max(24, sx1 - sx0)
    bh = max(24, sy1 - sy0)
    z = min(fill * sw / bw, fill * sh / bh)
    z = max(1.0, min(z, 3.2))
    return ((sx0 + sx1) / 2.0, (sy0 + sy1) / 2.0), z + drift


def camera_crop(shot, focus, zoom, aspect=1220 / 762):
    sw, sh = shot.size
    cw = sw / zoom
    chh = cw / aspect
    if chh > sh / zoom:
        chh = sh / zoom
        cw = chh * aspect
    x0 = min(max(focus[0] - cw / 2, 0), sw - cw)
    y0 = min(max(focus[1] - chh / 2, 0), sh - chh)
    return shot.crop((int(x0), int(y0), int(x0 + cw), int(y0 + chh))), (x0, y0, cw, chh)


# ── character card ─────────────────────────────────────────────────────────
def char_card(char, t, dur, name_jp, name_en, tag, seed=0):
    p = clamp01(t / max(dur, 0.001))
    reveal = ease_out(t / 0.16)
    frame = red_glow_bg(1.0, cx=0.68, cy=0.44).copy()
    frame.alpha_composite(SPEED_DIM[seed % len(SPEED_DIM)])

    # fixed sprite size: the whole head stays in frame, no per-frame rescale
    c, g, red_only, blue_only = char_scaled(char, int(H * 0.92))
    cw, chh = c.size
    drift = math.sin(t * 1.6) * 8

    # scale-up pop entrance — character grows into frame instead of sliding
    pop = 0.45 + 0.65 * ease_out(t / 0.14) + 0.08 * math.sin(t * math.pi * 4) * math.exp(-t * 8)
    pop = min(max(pop, 0.0), 1.12)
    cw_p, chh_p = int(cw * pop), int(chh * pop)
    c_p = c.resize((cw_p, chh_p), Image.Resampling.LANCZOS)
    dx = int(W * 0.67 - cw_p / 2 + drift)
    dy = int(H - chh_p + 16 + math.sin(t * 1.2 + 0.4) * 5)
    glow_a = 0.65 + 0.35 * math.sin(t * 3.4)

    if reveal < 1:
        gg = g.copy()
        gg.putalpha(gg.split()[-1].point(lambda v: int(v * reveal * glow_a)))
        gg = gg.resize((cw_p, chh_p), Image.Resampling.LANCZOS)
        frame.alpha_composite(gg, (dx, dy - 10))
        cc = c_p.copy()
        cc.putalpha(cc.split()[-1].point(lambda v: int(v * reveal)))
        frame.alpha_composite(cc, (dx, dy))
    else:
        gg = g.copy()
        gg.putalpha(gg.split()[-1].point(lambda v: int(v * glow_a)))
        gg = gg.resize((cw_p, chh_p), Image.Resampling.LANCZOS)
        frame.alpha_composite(gg, (dx, dy - 10))
        frame.alpha_composite(c_p, (dx, dy))

    # chroma split (scaled to match the pop-scaled sprite)
    off = int(4 + 3 * math.sin(t * 18))
    ro = red_only.resize((cw_p, chh_p), Image.Resampling.LANCZOS)
    bo = blue_only.resize((cw_p, chh_p), Image.Resampling.LANCZOS)
    frame.alpha_composite(ro, (dx - off, dy))
    frame.alpha_composite(bo, (dx + off, dy))

    frame = Image.alpha_composite(frame, BOTTOM_FADE)
    draw_particles(frame, t, alpha=110, big=True)

    # giant background kanji, drifting
    kl = tracked_text_layer(name_jp, kanji(430), (255, 32, 48, 26), 6)
    frame.alpha_composite(kl, (int(W * 0.02), int(H * 0.14 + math.sin(t * 1.1) * 10)))

    d = ImageDraw.Draw(frame)
    d.rectangle((96, 210, 100, 540), fill=(210, 20, 40, 235))
    draw_tracked(d, (128, 250), tag.upper(), mono(22, "SemiBold"), (255, 74, 88), 4)
    draw_kinetic(d, 124, 300, name_en, sans(92, "Black"), (245, 244, 242), t,
                 delay=0.03, stagger=0.016, span=0.22, rise=34)
    d.text((128, 404), name_jp, font=kanji(52), fill=(255, 70, 84, 240))

    hud_corners(d, 60, 56, W - 60, H - 56, (255, 60, 76, 120), 46)
    d.text((W - 74, H - 52), "CURSED CUT // CUE", font=mono(18, "Medium"),
           fill=(180, 52, 64, 160), anchor="rs")

    onoma(frame, t, ["ドン", "ゴッ", "バン"][seed % 3], seed)

    flash = 0.0
    if p < 0.045:
        flash = 0.55
    return finish(frame, t, flash=flash)


# ── UI beat ────────────────────────────────────────────────────────────────
def left_block(idx, desc):
    key = ("left", idx, desc)
    if key in _cache:
        return _cache[key]
    im = Image.new("RGBA", (608, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 604, H), fill=(5, 4, 5, 178))
    d.rectangle((604, 0, 608, H), fill=(150, 16, 30, 120))

    draw_tracked(d, (74, 190), f"0{idx + 1} — 08", mono(24, "SemiBold"), (255, 66, 84), 5)
    d.rectangle((74, 214, 214, 217), fill=(210, 24, 44, 240))

    d.rectangle((74, 500, 420, 502), fill=(90, 22, 30, 255))
    y = 536
    for ln in wrap(d, desc, sans(29), 452)[:3]:
        d.text((74, y), ln, font=sans(29), fill=(198, 194, 192))
        y += 40

    d.text((74, H - 96), "REAL SESSION // LOCAL RENDER", font=mono(18, "Medium"),
           fill=(150, 120, 124))
    d.text((74, H - 62), "nothing uploaded", font=mono(18, "Medium"), fill=(200, 46, 62))
    _cache[key] = im
    return im


def magnifier(frame, shot, src, box, label, t):
    """A detail lens card; the label reports the real optical scale."""
    if t < 0.06:
        return
    q = ease_out((t - 0.06) / 0.20)
    sx0, sy0, sx1, sy1 = src
    crop = shot.crop((max(0, sx0), max(0, sy0), min(shot.width, sx1), min(shot.height, sy1)))
    bw, bh = box[2], box[3]
    s = min((bw - 28) / crop.width, (bh - 42) / crop.height)
    big = crop.resize((max(1, int(crop.width * s)), max(1, int(crop.height * s))),
                      Image.Resampling.LANCZOS)
    card = Image.new("RGBA", (bw, bh), (7, 5, 7, 250))
    cd = ImageDraw.Draw(card)
    cd.rounded_rectangle((1, 1, bw - 2, bh - 2), radius=10, outline=(206, 24, 44, 255), width=2)
    card.alpha_composite(big.convert("RGBA"), ((bw - big.width) // 2, 34 + (bh - 34 - big.height) // 2))
    cd = ImageDraw.Draw(card)
    cd.text((14, 9), f"{label.upper()}  //  {s:.1f}×  //  DETAIL",
            font=mono(17, "SemiBold"), fill=(255, 84, 98))
    if q < 1:
        card.putalpha(card.split()[-1].point(lambda v: int(v * q)))
    frame.alpha_composite(card, (box[0], box[1] + int((1 - q) * 30)))


def ui_beat(key, t, dur, idx, name, name_jp, desc, spot, char, mag=None, seed=0):
    p = clamp01(t / max(dur, 0.001))
    frame = red_glow_bg(0.42, cx=0.9, cy=0.6).copy()

    # dim character, fully inside the frame — the head is never cropped
    c = char_dim(char)
    cw, chh = c.size
    frame.alpha_composite(c, (W - cw - 24, H - chh + 20))
    draw_particles(frame, t, alpha=60)

    # camera auto-fits the exact UI region this beat is about; a small
    # settle-in punch makes the cut land instead of simply appearing.
    shot = SHOTS[key]
    focus, zoom = fit_camera(shot, spot, fill=0.94, drift=0.03 * p)
    zoom *= 1.05 - 0.05 * ease_out(p / 0.24)
    crop, (cx0, cy0, ccw, cch) = camera_crop(shot, focus, zoom)
    panel = crop.resize((1220, 762), Image.Resampling.LANCZOS).convert("RGBA")

    # a two-frame glitch tear on the cut
    if p < 0.055:
        gl = panel.copy()
        rnd = random.Random(int(t * 1000))
        for _ in range(5):
            yy = rnd.randrange(0, 730)
            hh = rnd.randrange(6, 28)
            dx = rnd.randrange(-54, 54)
            gl.paste(panel.crop((0, yy, 1220, yy + hh)), (dx, yy))
        panel = gl

    px, py = 636, 176
    # build panel + shutter-in strips into one layer
    panel_full = Image.new("RGBA", (1220, 762), (0, 0, 0, 0))
    panel_full.alpha_composite(panel, (0, 0))
    for i in range(6):
        q = ease_out((p - i * 0.008) / 0.13)
        y0 = i * 127
        y1 = min(762, y0 + 127)
        strip = panel.crop((0, y0, 1220, y1))
        panel_full.alpha_composite(strip, (0, y0 - int((1 - q) * 70)))

    # scale-up pop entrance with ink-blot reveal — replaces the old slide animation
    pop = 0.30 + 0.80 * ease_out(p / 0.10) + 0.10 * math.sin(p * math.pi * 5) * math.exp(-p * 10)
    pop = min(max(pop, 0.0), 1.20)
    disp_w = int(1220 * pop)
    disp_h = int(762 * pop)
    disp_px = px + (1220 - disp_w) // 2
    disp_py = py + (762 - disp_h) // 2
    panel_disp = panel_full.resize((disp_w, disp_h), Image.Resampling.LANCZOS)
    if pop < 1.0:
        mask = Image.new("L", (disp_w, disp_h), 0)
        md = ImageDraw.Draw(mask)
        r = int(math.hypot(disp_w, disp_h) * 0.55 + p * 700)
        md.ellipse((disp_w / 2 - r, disp_h / 2 - r, disp_w / 2 + r, disp_h / 2 + r), fill=255)
        panel_disp.putalpha(mask)
    frame.alpha_composite(panel_disp, (disp_px, disp_py))

    d = ImageDraw.Draw(frame)
    d.rectangle((disp_px - 1, disp_py - 1, disp_px + disp_w, disp_py + disp_h),
                outline=(190, 22, 42, 220), width=2)
    hud_corners(d, disp_px - 18, disp_py - 18, disp_px + disp_w + 18, disp_py + disp_h + 18,
                (255, 52, 70, 210), 54, 3)
    sy = int((t * 260) % (disp_h + 140)) - 70
    frame.alpha_composite(SHEEN.resize((disp_w, 120), Image.Resampling.LANCZOS),
                          (disp_px, disp_py + sy))

    # ── spotlight: map the source rect through the crop, then clamp ────────
    sx_scale = disp_w / 1220.0
    sy_scale = disp_h / 762.0
    mapx = lambda x: disp_px + (x - cx0) / ccw * disp_w
    mapy = lambda y: disp_py + (y - cy0) / cch * disp_h
    sx0, sy0, sx1, sy1 = spot
    mx0 = max(disp_px + 2, mapx(sx0))
    my0 = max(disp_py + 2, mapy(sy0))
    mx1 = min(disp_px + disp_w - 2, mapx(sx1))
    my1 = min(disp_py + disp_h - 2, mapy(sy1))
    if mx1 - mx0 > 20 and my1 - my0 > 16:
        lock = ease_out(p / 0.16)
        inset = (1 - lock) * 30
        rx0, ry0 = mx0 - inset, my0 - inset
        rx1, ry1 = mx1 + inset, my1 + inset

        # a faint red wash makes the target read even over bright UI
        wash = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        wd = ImageDraw.Draw(wash)
        wd.rectangle((rx0, ry0, rx1, ry1), fill=(255, 18, 38, int(8 + 22 * (1 - lock))))
        frame = Image.alpha_composite(frame, wash)
        d = ImageDraw.Draw(frame)

        pulse = 0.5 + 0.5 * math.sin(t * 9)
        col = (255, 52, 72, int(170 + 70 * pulse))
        dashed(d, rx0, ry0, rx1, ry0, col, offset=int(t * 90))
        dashed(d, rx0, ry1, rx1, ry1, col, offset=int(t * 90) + 15)
        dashed(d, rx0, ry0, rx0, ry1, col, offset=int(t * 90))
        dashed(d, rx1, ry0, rx1, ry1, col, offset=int(t * 90) + 15)
        hud_corners(d, rx0, ry0, rx1, ry1, (255, 64, 84, 240), 24, 3)

        # scan line snaps down the target, then locks
        if p < 0.36:
            scan_y = ry0 + (ry1 - ry0) * ease_out(p / 0.36)
            d.line([(rx0, scan_y), (rx1, scan_y)], fill=(255, 96, 112, 205), width=2)
        else:
            mid = (ry0 + ry1) / 2
            d.line([(rx0, mid), (rx0 + 16, mid)], fill=(255, 96, 112, 160), width=2)
            d.line([(rx1 - 16, mid), (rx1, mid)], fill=(255, 96, 112, 160), width=2)

        tag = f"{name}  //  {'LOCK' if p >= 0.14 else 'SCAN'}"
        twid = d.textlength(tag, font=mono(16, "SemiBold")) + 22
        ly = ry0 - 30 if ry0 - 30 > disp_py + 4 else ry1 + 6
        blink = 1.0 if p < 0.14 or int(t * 8) % 2 == 0 else 0.45
        d.rectangle((rx0, ly, rx0 + twid, ly + 24), fill=(210, 24, 44, int(240 * blink)))
        d.text((rx0 + 11, ly + 4), tag, font=mono(16, "SemiBold"), fill=(255, 255, 255))
        if mag:
            d.line([(rx1, ry0), (mag[0], mag[1] + mag[3] / 2)], fill=(190, 22, 42, 150), width=2)

    # left text block + kinetic name
    frame.alpha_composite(left_block(idx, desc))
    d = ImageDraw.Draw(frame)
    fjp = kanji(230)
    frame.alpha_composite(tracked_text_layer(name_jp, fjp, (255, 32, 48, 20), 4), (30, 66))
    name_lines = wrap(d, name, sans(84, "Black"), 470)
    for li, ln in enumerate(name_lines):
        draw_kinetic(d, 72, 258 + li * 92, ln, sans(84, "Black"), (246, 245, 243), t,
                     delay=0.04 + li * 0.05, stagger=0.013, span=0.22, rise=30)
    d.text((76, 258 + len(name_lines) * 92 + 4), name_jp, font=kanji(46), fill=(255, 68, 84, 235))

    # underline wipes in under the name
    ul = ease_out(t / 0.26)
    if ul > 0:
        uy = 258 + len(name_lines) * 92 + 60
        d.rectangle((72, uy, 72 + int(238 * ul), uy + 4), fill=(210, 24, 44, 238))

    # beat progress — completed, filling, and a running time bar
    seg_w = (disp_w - 7 * 6) / 8
    for i in range(8):
        x0 = disp_px + i * (seg_w + 6)
        d.rectangle((x0, disp_py + disp_h + 30, x0 + seg_w, disp_py + disp_h + 34),
                    fill=(54, 12, 18, 220))
        frac = 1.0 if i < idx else (p if i == idx else 0.0)
        if frac > 0:
            d.rectangle((x0, disp_py + disp_h + 30, x0 + seg_w * frac, disp_py + disp_h + 34),
                        fill=(220, 26, 48, 235))
    d.rectangle((disp_px, disp_py + disp_h + 14, disp_px + disp_w, disp_py + disp_h + 17),
                fill=(42, 10, 15, 220))
    d.rectangle((disp_px, disp_py + disp_h + 14,
                 disp_px + disp_w * ((idx + p) / 8), disp_py + disp_h + 17),
                fill=(212, 22, 44, 230))
    d.text((disp_px, disp_py + disp_h + 44), f"{idx + 1:02d} / 08", font=mono(15, "Medium"),
           fill=(180, 60, 72))
    d.text((disp_px + disp_w, disp_py + disp_h + 44), "LIVE UI // LOCAL SESSION",
           font=mono(15, "Medium"), fill=(150, 56, 68), anchor="rs")

    # 2× lens
    if mag:
        magnifier(frame, shot, mag[4], (mag[0], mag[1], mag[2], mag[3]), name, t)

    onoma(frame, t, ["シュッ", "ゴゴ", "パン", "ドン"][seed % 4], seed)

    flash = 0.0
    if p < 0.03:
        flash = 0.65
    elif p < 0.06:
        flash = 0.2

    if p > 0.9:
        slash_overlay(frame, (p - 0.9) / 0.1, seed)

    return finish(frame, t, flash=flash)


def slash_overlay(frame, q, seed=0):
    d = ImageDraw.Draw(frame)
    x = -400 + q * (W + 900)
    wdt = 210
    d.polygon([(x, -50), (x + wdt, -50), (x + wdt - 260, H + 50), (x - 260, H + 50)],
              fill=(245, 243, 240, 235))
    d.polygon([(x + wdt, -50), (x + wdt + 26, -50), (x + wdt - 234, H + 50), (x + wdt - 260, H + 50)],
              fill=(220, 26, 46, 235))
    d.polygon([(x - 26, -50), (x, -50), (x - 260, H + 50), (x - 286, H + 50)],
              fill=(120, 10, 22, 200))


# ── scenes ─────────────────────────────────────────────────────────────────
def scene_stamp(t, dur):
    p = clamp01(t / dur)
    frame = Image.new("RGBA", (W, H), (4, 3, 4, 255))
    g = glow_sprite((170, 12, 26), 620)
    paste_center(frame, g, W / 2, H / 2, 220)
    d = ImageDraw.Draw(frame)

    kj = kanji(560)
    scale = 1.0 + max(0.0, 0.24 - p * 1.6)
    im = tracked_text_layer("呪", kj, (255, 40, 56, 255), 0)
    im = im.resize((int(im.width * scale), int(im.height * scale)), Image.Resampling.LANCZOS)
    paste_center(frame, im, W / 2, H / 2)

    draw_particles(frame, t, alpha=80)
    d = ImageDraw.Draw(frame)
    draw_tracked(d, (W / 2, H * 0.30), "JUJUTSU KAISEN", mono(24, "SemiBold"), (255, 72, 88, 220), 10, anchor="ms")
    draw_tracked(d, (W / 2, H * 0.72), "A CURSED CUT", mono(22, "Medium"), (220, 210, 208, 200), 9, anchor="ms")
    d.line([(W / 2 - 170, H * 0.755), (W / 2 + 170, H * 0.755)], fill=(200, 24, 44, 200), width=2)

    flash = 0.0 if p < 0.02 else (0.5 if p < 0.07 else 0.0)
    return finish(frame, t, flash=flash)


FEATURES = [
    dict(key="editor", idx=0, name="TIMELINE", jp="編集",
         desc="Multitrack cuts, keyframes, markers — scrubbed on your machine.",
         spot=(4, 700, 1436, 896), char="gojo", seed=1,
         mag=(940, 300, 900, 300, (250, 730, 700, 880))),
    dict(key="assistant", idx=1, name="AI AGENT", jp="呪言",
         desc="Type the edit. It plans the cuts, applies them and explains why.",
         spot=(4, 230, 218, 692), char="sukuna", seed=2,
         mag=(1220, 240, 500, 620, (4, 430, 218, 692))),
    dict(key="style", idx=2, name="STYLE", jp="術式",
         desc="Describe a look — or decode a reference video into a style.",
         spot=(0, 88, 218, 400), char="megumi", seed=3,
         mag=(1220, 240, 500, 620, (0, 88, 218, 400))),
    dict(key="brief", idx=3, name="BRIEF → CUT", jp="起承転結",
         desc="A topic and a runtime become a whole cut, as one undoable step.",
         spot=(0, 88, 218, 545), char="nobara", seed=4,
         mag=(1220, 240, 500, 620, (0, 88, 218, 430))),
    dict(key="music", idx=4, name="MUSIC", jp="音",
         desc="Search, preview and lay tracks on the timeline before you edit.",
         spot=(0, 88, 218, 695), char="yuji", seed=5,
         mag=(1220, 240, 500, 620, (4, 300, 218, 650))),
    dict(key="voice", idx=5, name="VOICE", jp="声",
         desc="Generate a voiceover, then caption it with real timing.",
         spot=(0, 88, 218, 695), char="gojo", seed=6,
         mag=(1220, 240, 500, 620, (4, 88, 218, 430))),
    dict(key="captions", idx=6, name="CAPTIONS", jp="字幕",
         desc="Styled captions that live on the timeline — not burned on.",
         spot=(0, 88, 218, 695), char="sukuna", seed=7,
         mag=(1220, 240, 500, 620, (4, 88, 218, 400))),
    dict(key="export", idx=7, name="EXPORT", jp="出力",
         desc="Render a real MP4 in the browser. No upload, no render farm.",
         spot=(1380, 4, 1438, 36), char="megumi", seed=8,
         mag=(1150, 300, 620, 300, (1330, 0, 1440, 46))),
]


def build_beats():
    out = []
    for i, f in enumerate(FEATURES):
        a = FEAT0 + i * FEAT_D
        out.append((a, a + FEAT_D, f))
    return out


BEATS = build_beats()

INTRO = [
    (0.00, STAMP_END, "stamp"),
    (CARD0, CARD0 + CARD_D, "gojo"),
    (CARD0 + CARD_D, CARD0 + 2 * CARD_D, "sukuna"),
    (CARD0 + 2 * CARD_D, FEAT0, "yuji"),
]

CARDS = {
    "gojo": ("五条悟", "SATORU GOJO", "SPECIAL GRADE // 01"),
    "sukuna": ("両面宿儺", "RYOMEN SUKUNA", "KING OF CURSES // 02"),
    "yuji": ("虎杖悠仁", "YUJI ITADORI", "DOMAIN EXPANSION // 03"),
}


def scene_flash_montage(t, dur):
    keys = ["gojo", "sukuna", "megumi", "nobara", "yuji", "gojo", "sukuna", "megumi"]
    step = dur / len(keys)
    i = min(len(keys) - 1, int(t / step))
    local = t - i * step
    key = keys[i]
    jp, en = {
        "gojo": ("無量空処", "UNLIMITED VOID"),
        "sukuna": ("伏魔御廚子", "MALEVOLENT SHRINE"),
        "megumi": ("領域展開", "DOMAIN EXPANSION"),
        "nobara": ("芻霊呪法", "STRAW DOLL"),
        "yuji": ("黒閃", "BLACK FLASH"),
    }[key]
    frame = char_card(key, local, step, jp, en, "DOMAIN", seed=i)
    if local < step * 0.22:
        inv = frame.convert("L").convert("RGB").convert("RGBA")
        frame = Image.composite(inv, frame, Image.new("L", (W, H), 235 if int(local * 30) % 2 else 120))
    for k in range(4):
        yy = random.Random(int(t * 90) + k).randrange(120, H - 160)
        hh = random.Random(int(t * 70) + k).randrange(6, 26)
        strip = frame.crop((0, yy, W, yy + hh))
        frame.paste(strip, (random.Random(int(t * 60) + k).randrange(-24, 24), yy))
    return finish(frame, t, flash=0.4 if local < 0.04 else 0.0)


def scene_repo(t, dur):
    p = clamp01(t / dur)
    frame = Image.new("RGBA", (W, H), (4, 3, 4, 255))
    g = glow_sprite((120, 8, 20), 700)
    paste_center(frame, g, W / 2, H * 0.42, 150)
    d = ImageDraw.Draw(frame)
    draw_tracked(d, (W / 2, H * 0.40), "MIT-LICENSED · BROWSER-ONLY", mono(26, "Medium"),
                 (255, 70, 86, 220), 8, anchor="ms")
    draw_tracked(d, (W / 2, H * 0.50), "github.com/emminence-00/cue", sans(58, "Bold"),
                 (240, 238, 236), 1, anchor="ms")
    draw_tracked(d, (W / 2, H * 0.60), "BUILT WITH CUE", mono(22, "Medium"),
                 (150, 130, 132), 8, anchor="ms")
    fade = clamp01((p - 0.72) / 0.28)
    res = finish(frame, t)
    if fade:
        res = Image.blend(res, Image.new("RGB", (W, H), (0, 0, 0)), fade * 0.9)
    return res


# ── timeline ───────────────────────────────────────────────────────────────
def compose(t):
    if t < STAMP_END:
        return scene_stamp(t, STAMP_END)
    for i, (a, b, key) in enumerate(INTRO[1:], start=1):
        if a <= t < b:
            jp, en, tag = CARDS[key]
            return char_card(key, t - a, b - a, jp, en, tag, seed=i)

    for a, b, f in BEATS:
        if a <= t < b:
            return ui_beat(f["key"], t - a, b - a, f["idx"], f["name"], f["jp"],
                           f["desc"], f["spot"], f["char"], mag=f["mag"], seed=f["seed"])

    if t < MONTAGE1:
        return scene_flash_montage(t - MONTAGE0, MONTAGE1 - MONTAGE0)

    if t < JU1:
        local = t - JU0
        frame = Image.new("RGBA", (W, H), (3, 2, 3, 255))
        g = glow_sprite((180, 12, 26), 560)
        paste_center(frame, g, W / 2, H / 2, 220)
        d = ImageDraw.Draw(frame)
        im = tracked_text_layer("呪", kanji(480), (255, 38, 54, 255), 0)
        paste_center(frame, im, W / 2, H / 2)
        draw_particles(frame, t, alpha=70)
        return finish(frame, t, flash=0.95 if local < 0.05 else 0.0)

    if t < CUE1:
        local = t - CUE0
        frame = Image.new("RGBA", (W, H), (235, 233, 230, 255))
        d = ImageDraw.Draw(frame)
        text = "CUE"
        f = sans(360, "Black")
        lw = tw(d, text, f, 10)
        draw_tracked(d, (W / 2 - lw / 2, H * 0.60), text, f, (18, 16, 18), 10)
        d.rectangle((W / 2 - lw / 2, H * 0.62, W / 2 + lw / 2, H * 0.625), fill=(200, 22, 42))
        draw_tracked(d, (W / 2, H * 0.72), "MAKE THE EDIT", mono(30, "SemiBold"), (30, 26, 28), 9, anchor="ms")
        q = clamp01(local / 0.18)
        res = frame.convert("RGB")
        ImageDraw.Draw(res).polygon(
            [(0, H * 0.30), (int(W * q), H * 0.24), (int(W * q) - 80, H * 0.34), (0, H * 0.40)],
            fill=(210, 20, 40))
        return finish(res.convert("RGBA"), t, flash=0.4 if local < 0.05 else 0.0)

    if t < MAKE1:
        local = t - MAKE0
        frame = Image.new("RGBA", (W, H), (4, 3, 4, 255))
        g = glow_sprite((150, 10, 22), 700)
        paste_center(frame, g, W / 2, H * 0.52, 160)
        d = ImageDraw.Draw(frame)
        f = sans(300, "Black")
        lw = tw(d, "CUE", f, 8)
        draw_tracked(d, (W / 2 - lw / 2, H * 0.58), "CUE", f, (244, 242, 240), 8)
        draw_tracked(d, (W / 2, H * 0.68), "make the edit.", sans(56, "Medium"), (255, 66, 82), 0, anchor="ms")
        q = clamp01(local / 0.55)
        d.line([(W / 2 - 300, H * 0.72), (W / 2 - 300 + 600 * q, H * 0.72)], fill=(210, 22, 42), width=3)
        draw_particles(frame, t, alpha=60)
        return finish(frame, t, flash=0.6 if local < 0.05 else 0.0)

    return scene_repo(t - REPO0, TOTAL - REPO0)


# ── sound design ───────────────────────────────────────────────────────────
SR = 48000
_rng = np.random.default_rng(7)


def _lowpass(x, k):
    return np.convolve(x, np.ones(k) / k, mode="same")


def sfx_impact(dur=0.55, f0=160.0, f1=40.0, gain=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f0 * np.exp(-t * 4.5) + f1
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / (dur * 0.32))
    noise = _lowpass(_rng.normal(0, 1, n), 40) * np.exp(-t / (dur * 0.07))
    click = np.sin(2 * np.pi * 2600 * t) * np.exp(-t / 0.006)
    return (0.8 * body + 0.35 * noise + 0.25 * click) * gain


def sfx_whoosh(dur=0.32, gain=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    noise = _rng.normal(0, 1, n)
    band = _lowpass(noise, 5) - _lowpass(noise, 90)
    env = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 2
    sweep = np.sin(2 * np.pi * (400 + 900 * (t / dur)) * t) * 0.18
    return (band * 1.6 + sweep) * env * gain


def sfx_tick(gain=1.0):
    n = int(0.05 * SR)
    t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 2100 * t) + 0.4 * _rng.normal(0, 1, n)) * np.exp(-t / 0.012) * gain


def sfx_riser(dur=0.9, gain=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    noise = _lowpass(_rng.normal(0, 1, n), 3)
    tone = np.sin(2 * np.pi * (180 + 1500 * (t / dur) ** 2) * t)
    env = (t / dur) ** 2
    return (noise * 0.8 + tone * 0.5) * env * gain


def sfx_chime(gain=1.0):
    n = int(0.8 * SR)
    t = np.arange(n) / SR
    a = np.sin(2 * np.pi * 880 * t) * np.exp(-t / 0.22)
    b = np.sin(2 * np.pi * 1320 * t) * np.exp(-t / 0.16)
    return (a + 0.6 * b) * gain


def sfx_pop(dur=0.16, gain=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = 900 * np.exp(-t * 18) + 160
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.045)
    click = np.sin(2 * np.pi * 3400 * t) * np.exp(-t / 0.004)
    return (body + 0.35 * click) * gain


def sfx_glitch(dur=0.18, gain=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    noise = _rng.normal(0, 1, n)
    gate = (np.sin(2 * np.pi * 38 * t) > 0.1).astype(np.float32)
    buzz = np.sin(2 * np.pi * 240 * t) * 0.3
    env = np.exp(-t / (dur * 0.55))
    return (noise * 0.55 + buzz) * gate * env * gain


def build_bed():
    os.makedirs(os.path.join(ROOT, "work"), exist_ok=True)
    tmp = os.path.join(ROOT, "work", "music.wav")
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-ss", str(MUSIC_START), "-t", str(TOTAL + 0.2),
        "-i", os.path.join(ROOT, "audio", "Monkeys_Spinning_Monkeys.mp3"),
        "-ac", "2", "-ar", str(SR), tmp,
    ], check=True)
    w = wave.open(tmp)
    n = min(int(TOTAL * SR), w.getnframes())
    music = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32).reshape(-1, 2) / 32768
    w.close()
    rms = float(np.sqrt(np.mean(music ** 2))) or 1.0
    music *= 0.13 / rms
    bed = music.copy()

    peak = float(np.max(np.abs(bed))) or 1.0
    bed = np.tanh(bed / peak * 1.1) * 0.92
    out = os.path.join(ROOT, "work", "bed.wav")
    pcm = (bed * 32767).astype(np.int16)
    w = wave.open(out, "wb")
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
    w.close()
    return out


# ── encode ─────────────────────────────────────────────────────────────────
def encode():
    out = os.path.join(ROOT, "jjk-edit.mp4")
    bed = build_bed()
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "pipe:0",
        "-i", bed,
        "-filter_complex",
        f"[1:a]afade=t=in:st=0:d=0.08,afade=t=out:st={TOTAL - 1.4}:d=1.4,"
        f"loudnorm=I=-14:TP=-1.0:LRA=9,aresample=48000[a]",
        "-map", "0:v", "-map", "[a]",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
        "-shortest", out,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for i in range(NFRAMES):
        t = i / FPS
        frame = compose(t)
        if i % 60 == 0:
            print(f"\r{i}/{NFRAMES}", end="", flush=True)
        proc.stdin.write(frame.tobytes())
    proc.stdin.close()
    proc.wait()
    print(f"\nWrote {out} · {TOTAL}s · {NFRAMES} frames")


def preview(n=12):
    os.makedirs(os.path.join(ROOT, "work"), exist_ok=True)
    for i in range(n):
        t = TOTAL * i / (n - 1) if n > 1 else 0
        if t >= TOTAL:
            t = TOTAL - 0.01
        frame = compose(t)
        p = os.path.join(ROOT, "work", f"jjk-{i:02d}-{int(t * FPS):04d}.png")
        frame.save(p)
        print(p)


if __name__ == "__main__":
    if "--preview" in sys.argv:
        k = int(sys.argv[sys.argv.index("--preview") + 1]) if len(sys.argv) > sys.argv.index("--preview") + 1 else 12
        preview(k)
    elif "--audio" in sys.argv:
        print(build_bed())
    else:
        encode()
