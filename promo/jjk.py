#!/usr/bin/env python3
"""Cue / "cursed cut" promo — a JJK-flavoured motion-graphics edit.

The point of this clip is to prove Cue can *make an edit*, not just take
screenshots. So the spine is hand-built motion graphics in the JJK visual
language (blood moon, cursed sigils, black-flash impacts, speed lines,
displaced type) and the product is cut into it as feature beats.

Everything is drawn with PIL and piped to ffmpeg.

    python3 promo/jjk.py                 # render promo/jjk-edit.mp4
    python3 promo/jjk.py --preview 10    # dump 10 stills across the cut
"""
import math
import random
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
PROMO = ROOT / "promo"
SHOTS = PROMO / "shots"
MUSIC = PROMO / "audio" / "holst-mars.ogg"
OUT = PROMO / "jjk-edit.mp4"
FD = ROOT / "node_modules" / "geist" / "dist" / "fonts"

W, H = 1920, 1080
FPS = 30

SANS_P = FD / "geist-sans" / "Geist-Regular.ttf"
SEMI_P = FD / "geist-sans" / "Geist-SemiBold.ttf"
BOLD_P = FD / "geist-sans" / "Geist-Bold.ttf"
MONO_P = FD / "geist-mono" / "GeistMono-Regular.ttf"
KANJI_P = "/System/Library/Fonts/Hiragino Sans GB.ttc"

INK = (238, 238, 240)
MUTE = (150, 148, 152)
RED = (214, 16, 42)
RED_HOT = (255, 74, 92)
PURPLE = (142, 70, 214)
WHITE = (255, 255, 255)


# ---------------------------------------------------------------- utilities
def clamp(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))


def ease_out(t):
    t = clamp(t)
    return 1 - (1 - t) ** 3


def ease_io(t):
    t = clamp(t)
    return 4 * t * t * t if t < 0.5 else 1 - (-2 * t + 2) ** 3 / 2


def font(path, size, index=0):
    return ImageFont.truetype(str(path), size, index=index)


F_HUD = font(MONO_P, 24)
F_HUD_SM = font(MONO_P, 19)
F_LABEL = font(SEMI_P, 58)
F_DESC = font(SANS_P, 27)
F_BIG = font(BOLD_P, 200)
F_SUB = font(SANS_P, 34)
F_CARD = font(MONO_P, 24)
K = lambda size, w=2: font(KANJI_P, size, index=2 if w == 6 else 0)


def tracked(d, xy, text, fnt, fill, tracking=3.0):
    x, y = xy
    for ch in text:
        d.text((x, y), ch, font=fnt, fill=fill)
        x += d.textlength(ch, font=fnt) + tracking
    return x


def tw(d, text, fnt, tracking=0.0):
    return sum(d.textlength(c, font=fnt) + tracking for c in text)


def text_image(text, fnt, fill, stroke=0, stroke_fill=None, pad=40):
    tmp = Image.new("RGBA", (8, 8))
    dd = ImageDraw.Draw(tmp)
    box = dd.textbbox((0, 0), text, font=fnt, stroke_width=stroke)
    w = max(1, box[2] - box[0])
    h = max(1, box[3] - box[1])
    im = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    dd = ImageDraw.Draw(im)
    dd.text((pad - box[0], pad - box[1]), text, font=fnt, fill=fill,
            stroke_width=stroke, stroke_fill=stroke_fill)
    return im


def paste_scaled(base, layer, center, scale):
    if scale <= 0.01:
        return
    w = max(1, int(layer.width * scale))
    h = max(1, int(layer.height * scale))
    r = layer.resize((w, h), Image.LANCZOS)
    base.alpha_composite(r, (int(center[0] - w / 2), int(center[1] - h / 2)))


def glow(layer, radius=28, gain=1.0):
    g = layer.filter(ImageFilter.GaussianBlur(radius))
    px = g.load()
    for y in range(0, g.height, 2):
        for x in range(0, g.width, 2):
            r, gg, b, a = px[x, y]
            px[x, y] = (int(r * gain), int(gg * gain), int(b * gain),
                        int(min(255, a * 1.4)))
    return g


def speed_lines(d, cx, cy, seed, n=110, color=(255, 255, 255, 26),
                r0=110, r1=1500):
    rnd = random.Random(seed)
    for _ in range(n):
        a = rnd.uniform(0, math.tau)
        ra = rnd.uniform(r0, r0 * 1.7)
        rb = rnd.uniform(r1 * 0.65, r1)
        d.line(
            [(cx + math.cos(a) * ra, cy + math.sin(a) * ra),
             (cx + math.cos(a) * rb, cy + math.sin(a) * rb)],
            fill=color, width=rnd.choice((1, 1, 2, 3)),
        )


def slash_poly(cx, cy, ang, length, thick, skew=0.0):
    dx, dy = math.cos(ang), math.sin(ang)
    nx, ny = -dy, dx
    half = length / 2
    skew = thick * skew
    return [
        (cx - dx * half + nx * thick, cy - dy * half + ny * thick),
        (cx + dx * half + nx * thick, cy + dy * half + ny * thick),
        (cx + dx * half + nx * thick * skew, cy + dy * half + ny * thick * skew),
        (cx - dx * half + nx * thick * skew, cy - dy * half + ny * thick * skew),
    ]


# ---------------------------------------------------------------- look
def _radial_meter():
    small = (120, 68)
    im = Image.new("L", small, 0)
    px = im.load()
    cw, ch = small
    for y in range(ch):
        for x in range(cw):
            nx = (x - cw / 2) / (cw / 2)
            ny = (y - ch / 2) / (ch / 2)
            r = clamp(math.sqrt(nx * nx + ny * ny)) ** 2.3
            px[x, y] = int(255 * r)
    return im.resize((W, H), Image.BICUBIC)


VIGNETTE = _radial_meter()

SCAN = Image.new("L", (W, H), 0)
_sd = ImageDraw.Draw(SCAN)
for _y in range(0, H, 3):
    _sd.line([(0, _y), (W, _y)], fill=26)


def finish(base, t, hud=True, vig=0.82, scan=0.55):
    """Grade + vignette + scanlines + HUD, returns RGB."""
    base = base.convert("RGBA")
    v = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    v.putalpha(VIGNETTE.point(lambda p: int(p * vig)))
    base.alpha_composite(v)
    if scan:
        s = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        s.putalpha(SCAN.point(lambda p: int(p * scan)))
        base.alpha_composite(s)
    if hud:
        d = ImageDraw.Draw(base)
        tc = f"00:{int(t) // 60:02d}:{int(t) % 60:02d}:{int((t % 1) * 30):02d}"
        d.text((46, H - 58), "CUE", font=font(MONO_P, 26), fill=(230, 230, 232, 150))
        d.text((46 + 58, H - 56), "// " + tc, font=F_HUD_SM, fill=(140, 140, 146, 120))
        right = "CURSED CUT // CUE"
        d.text((W - 46 - tw(d, right, F_HUD_SM, 2), H - 56), right,
               font=F_HUD_SM, fill=(150, 40, 52, 140))
    return base.convert("RGB")


# ---------------------------------------------------------------- graphics
def blood_moon(size=900):
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = size / 2
    for i in range(44, 0, -1):
        rr = c * i / 44
        a = int(255 * (0.30 + 0.70 * (1 - i / 44)))
        d.ellipse([c - rr, c - rr, c + rr, c + rr],
                  fill=(int(150 * (1 - i / 44 * 0.55)),
                        int(18 + 20 * (1 - i / 44)),
                        int(30 + 12 * (1 - i / 44)), a))
    rnd = random.Random(11)
    for _ in range(18):
        a = rnd.uniform(0, math.tau)
        rr = rnd.uniform(0, c * 0.62)
        x, y = c + math.cos(a) * rr, c + math.sin(a) * rr
        cr = rnd.uniform(size * 0.012, size * 0.05)
        d.ellipse([x - cr, y - cr, x + cr, y + cr], fill=(86, 8, 16, 210))
    return im


MOON = blood_moon()
MOON_GLOW = glow(MOON, 60, 1.6)


def sigil_layer(size=1180):
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = size / 2
    for r, wd, col in [(540, 5, RED), (470, 2, RED_HOT),
                       (392, 7, PURPLE), (322, 2, RED)]:
        d.ellipse([c - r, c - r, c + r, c + r], outline=col + (200,), width=wd)
    for i in range(84):
        a = i * math.tau / 84
        r0 = 540
        r1 = 558 if i % 7 == 0 else 548
        d.line([(c + math.cos(a) * r0, c + math.sin(a) * r0),
                (c + math.cos(a) * r1, c + math.sin(a) * r1)],
               fill=RED_HOT + (210,), width=2)
    pts = []
    for i in range(5):
        a = -math.pi / 2 + i * 4 * math.pi / 5
        pts.append((c + math.cos(a) * 400, c + math.sin(a) * 400))
    d.line(pts + [pts[0]], fill=(230, 60, 80, 150), width=6, joint="curve")
    # inner runes
    runes = "呪術式領域展開黒閃"
    rr = 300
    for i, ch in enumerate(runes):
        a = i * math.tau / len(runes)
        x = c + math.cos(a) * rr
        y = c + math.sin(a) * rr
        glyph = text_image(ch, K(38), (240, 210, 214, 210), pad=4)
        im.alpha_composite(glyph, (int(x - glyph.width / 2), int(y - glyph.height / 2)))
    return im


SIGIL = sigil_layer()
SIGIL_GLOW = glow(SIGIL, 26, 1.5)


def spark(cx, cy, seed, n=26, color=(255, 90, 100, 230)):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    rnd = random.Random(seed)
    for _ in range(n):
        a = rnd.uniform(0, math.tau)
        r = rnd.uniform(60, 620)
        d.line([(cx, cy), (cx + math.cos(a) * r, cy + math.sin(a) * r)],
               fill=color, width=rnd.choice((1, 2, 3)))
    return im


# ---------------------------------------------------------------- scenes
def scene_cold(p, dur):
    """Black → red slash → 呪 stamp."""
    img = Image.new("RGBA", (W, H), (4, 2, 4, 255))
    d = ImageDraw.Draw(img)
    for y in range(0, H, 16):
        a = 12 + int(10 * math.sin(y * 0.05 + p * 8))
        d.line([(0, y), (W, y)], fill=(46, 4, 10, a), width=1)

    # sweeping slash
    sp = ease_out(min(1, p / 0.55))
    if p > 0.05:
        x0 = -300 + sp * (W + 900)
        pts = slash_poly(x0, H * 0.5, -0.32, 2600, 10, skew=0.15)
        d.polygon(pts, fill=(255, 255, 255, 220))
        pts2 = slash_poly(x0 - 40, H * 0.5 + 18, -0.32, 2600, 34, skew=0.1)
        d.polygon(pts2, fill=(214, 16, 42, 150))

    # stamp
    if p > 0.85:
        q = clamp((p - 0.85) / 0.3)
        s = 1.0 + (1 - ease_out(q)) * 1.4
        glyph = text_image("呪", K(520), (244, 236, 238, 255),
                           stroke=10, stroke_fill=(214, 16, 42, 255))
        paste_scaled(img, glow(glyph, 34, 1.8), (W / 2, H / 2 - 30), s)
        paste_scaled(img, glyph, (W / 2, H / 2 - 30), s)
        if p > 1.15:
            d = ImageDraw.Draw(img)
            label = "CUE"
            lw = tw(d, label, font(SEMI_P, 40), 10)
            tracked(d, (W / 2 - lw / 2, H / 2 + 270), label,
                    font(SEMI_P, 40), (232, 30, 52, 255), 10)
    return img


def scene_moon(p, dur):
    img = Image.new("RGBA", (W, H), (3, 2, 3, 255))
    d = ImageDraw.Draw(img)
    speed_lines(d, W * 0.5, H * 0.52, seed=3, n=130,
                color=(220, 40, 54, 24), r0=240, r1=1600)
    rise = ease_out(min(1, p / 0.9))
    cy = H * 0.52 + (1 - rise) * 260
    scale = 0.9 + 0.12 * ease_io(p)
    paste_scaled(img, MOON_GLOW, (W * 0.5, cy), scale * 1.15)
    paste_scaled(img, MOON, (W * 0.5, cy), scale)

    # vertical kanji, right side
    if p > 0.3:
        q = clamp((p - 0.3) / 0.4)
        for i, ch in enumerate("領域展開"):
            y = H * 0.16 + i * 128 - (1 - ease_out(q)) * 60
            g = text_image(ch, K(96), (240, 226, 228, int(235 * q)), pad=10)
            img.alpha_composite(g, (int(W * 0.8 - g.width / 2), int(y)))
    # flicker band
    band = int((p * 900) % H)
    d = ImageDraw.Draw(img)
    d.rectangle([0, band, W, band + 2], fill=(255, 60, 80, 40))
    return img


def scene_sigil(p, dur):
    img = Image.new("RGBA", (W, H), (4, 2, 6, 255))
    d = ImageDraw.Draw(img)
    speed_lines(d, W * 0.5, H * 0.5, seed=9, n=90,
                color=(150, 70, 220, 26), r0=260, r1=1500)
    ang = p * 40
    rot = SIGIL.rotate(ang, resample=Image.BICUBIC, center=(SIGIL.width / 2, SIGIL.height / 2))
    rot2 = SIGIL.rotate(-ang * 0.6, resample=Image.BICUBIC, center=(SIGIL.width / 2, SIGIL.height / 2))
    s = 0.92 + 0.1 * ease_io(p)
    paste_scaled(img, glow(rot, 30, 1.5), (W * 0.5, H * 0.5), s * 1.08)
    paste_scaled(img, rot2, (W * 0.5, H * 0.5), s * 0.72)
    paste_scaled(img, rot, (W * 0.5, H * 0.5), s)

    if p > 0.25:
        q = clamp((p - 0.25) / 0.3)
        g = text_image("呪", K(150), (255, 240, 242, int(240 * q)),
                       stroke=4, stroke_fill=(214, 16, 42, int(240 * q)), pad=12)
        img.alpha_composite(g, (int(W * 0.5 - g.width / 2), int(H * 0.5 - g.height / 2)))
    return img


def scene_black_flash(p, dur):
    """黒閃 — the impact beat."""
    img = Image.new("RGBA", (W, H), (3, 1, 3, 255))
    d = ImageDraw.Draw(img)
    cx, cy = W * 0.5, H * 0.5
    speed_lines(d, cx, cy, seed=21, n=150, color=(255, 255, 255, 30),
                r0=80, r1=1700)
    # triple slash
    for i, (ang, off) in enumerate([(-0.5, -90), (0.35, 40), (-0.15, 150)]):
        grow = ease_out(clamp((p - i * 0.06) / 0.28))
        if grow <= 0:
            continue
        L = (W + 700) * grow
        d.polygon(slash_poly(cx + off, cy, ang, L, 6, 0.12),
                  fill=(255, 255, 255, 210))
        d.polygon(slash_poly(cx + off, cy + 10, ang, L, 26, 0.08),
                  fill=(214, 16, 42, 130))
    # sparks
    if p > 0.2:
        img.alpha_composite(spark(cx, cy, seed=int(p * 60) + 7,
                                  n=30, color=(255, 120, 130, 210)))
    # 黒閃 stamp
    if p > 0.2:
        q = clamp((p - 0.2) / 0.22)
        s = 1.0 + (1 - ease_out(q)) * 1.2
        g = text_image("黒閃", K(240), (250, 246, 248, 255),
                       stroke=8, stroke_fill=(214, 16, 42, 255), pad=24)
        paste_scaled(img, glow(g, 40, 2.0), (cx, cy), s)
        paste_scaled(img, g, (cx, cy), s)
    return img


def scene_finale(p, dur):
    img = Image.new("RGBA", (W, H), (4, 2, 4, 255))
    d = ImageDraw.Draw(img)
    speed_lines(d, W * 0.5, H * 0.45, seed=33, n=70,
                color=(214, 16, 42, 18), r0=200, r1=1400)
    # slash behind wordmark
    wp = ease_out(clamp(p / 0.5))
    d.polygon(slash_poly(W * 0.5 - (1 - wp) * W, H * 0.43, -0.06,
                         W * 1.4, 5, 0.05), fill=(214, 16, 42, 190))

    word = text_image("CUE", font(BOLD_P, 300), (244, 240, 242, 255), pad=30)
    paste_scaled(img, glow(word, 46, 1.4), (W / 2, H * 0.44), 1.0)
    paste_scaled(img, word, (W / 2, H * 0.44), 1.0)

    if p > 0.55:
        q = clamp((p - 0.55) / 0.45)
        d = ImageDraw.Draw(img)
        sub = "make the edit."
        sw = tw(d, sub, F_SUB, 3)
        d.text((W / 2 - sw / 2, H * 0.62), sub,
               font=F_SUB, fill=(int(232 * q), int(232 * q), int(234 * q), 255))
    if p > 1.4:
        d = ImageDraw.Draw(img)
        repo = "github.com/emminence-00/cue"
        rw = tw(d, repo, font(MONO_P, 28), 2)
        d.text((W / 2 - rw / 2, H * 0.72), repo,
               font=font(MONO_P, 28), fill=(160, 156, 160, 255))
        tag = "browser-only  //  nothing uploads  //  open source"
        tw2 = tw(d, tag, F_CARD, 2)
        d.text((W / 2 - tw2 / 2, H * 0.78), tag,
               font=F_CARD, fill=(120, 110, 114, 255))
    return img


# ---------------------------------------------------------------- features
SHOT_CACHE = {}


def shot(name):
    if name not in SHOT_CACHE:
        SHOT_CACHE[name] = Image.open(SHOTS / name).convert("RGB")
    return SHOT_CACHE[name]


def cover(img, zoom, focus=(0.5, 0.5)):
    s = max(W / img.width, H / img.height) * zoom
    nw, nh = int(img.width * s) + 1, int(img.height * s) + 1
    r = img.resize((nw, nh), Image.LANCZOS)
    fx = int(focus[0] * nw - W / 2)
    fy = int(focus[1] * nh - H / 2)
    fx = max(0, min(nw - W, fx))
    fy = max(0, min(nh - H, fy))
    return r.crop((fx, fy, fx + W, fy + H))


def grade(img):
    g = ImageOps.grayscale(img)
    duo = ImageOps.colorize(g, black=(10, 5, 8), white=(255, 148, 156))
    img = Image.blend(img, duo, 0.30)
    img = Image.blend(img, Image.new("RGB", img.size, (7, 4, 7)), 0.24)
    return img


def label_panel(img, kanji, label, desc, idx, side, enter=1.0):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    pw, pad = 660, 64
    slide = int((1 - ease_out(enter)) * 90)
    px = (70 if side == "left" else W - 70 - pw) + (slide if side == "right" else -slide)
    top, bot = H // 2 - 236, H // 2 + 236
    d.rectangle([px, top, px + pw, bot], fill=(5, 3, 6, 176))
    bar_x = px if side == "left" else px + pw - 8
    d.rectangle([bar_x, top, bar_x + 8, bot], fill=RED + (255,))
    if pad == 0:
        pass
    tx = px + 46

    d.text((tx, top + 30), f"CUE // {idx:02d}", font=F_HUD_SM, fill=(150, 40, 52, 210))
    kg = text_image(kanji, K(118), (244, 226, 230, 255), pad=8)
    layer.alpha_composite(kg, (int(tx - 4), int(top + 66)))
    d.text((tx, top + 214), "", font=F_DESC)
    tracked(d, (tx, top + 220), label, F_LABEL, (240, 238, 240, 255), 3)
    # description, wrap at ~ (pw-90)
    words = desc.split()
    line, lines = "", []
    maxw = pw - 96
    for word in words:
        test = (line + " " + word).strip()
        if d.textlength(test, font=F_DESC) > maxw and line:
            lines.append(line)
            line = word
        else:
            line = test
    if line:
        lines.append(line)
    yy = top + 306
    for ln in lines:
        d.text((tx, yy), ln, font=F_DESC, fill=(168, 164, 170, 255))
        yy += 38
    d.rectangle([tx, bot - 34, tx + 96, bot - 31], fill=(214, 16, 42, 220))
    img.alpha_composite(layer)


FEATURES = [
    ("02-timeline.png", "編集", "TIMELINE", "multitrack cuts, trims, keyframes, snapping", "right"),
    ("03-assistant.png", "指示", "ASSISTANT", "plain language in, undoable edits out", "right"),
    ("04-style.png", "様式", "STYLE", "rebuild any edit's rhythm and grade", "right"),
    ("05-brief.png", "構成", "BRIEF", "one topic becomes a full cut", "right"),
    ("06-music.png", "音楽", "MUSIC", "licensed tracks + CC0 sound effects", "right"),
    ("08-voice.png", "音声", "VOICE", "voiceover with timed, styled captions", "right"),
    ("01-editor.png", "合成", "COMPOSITE", "text, stickers, filters, cutout, reframe", "right"),
    ("01-editor.png", "出力", "EXPORT", "a real H.264 / AAC MP4, locally", "right"),
]


def scene_feature(i, p, dur):
    shot_name, kanji, label, desc, side = FEATURES[i]
    zoom = 1.03 + 0.05 * ease_io(p) if i % 2 == 0 else 1.09 - 0.05 * ease_io(p)
    img = grade(cover(shot(shot_name), zoom, (0.42, 0.44))).convert("RGBA")
    # red edge light
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W - 1, H - 1], outline=(214, 16, 42, 90), width=3)
    # corner brackets
    for (cx, cy, sx, sy) in [(34, 34, 1, 1), (W - 34, 34, -1, 1),
                             (34, H - 34, 1, -1), (W - 34, H - 34, -1, -1)]:
        d.line([(cx, cy), (cx + sx * 52, cy)], fill=(255, 255, 255, 200), width=3)
        d.line([(cx, cy), (cx, cy + sy * 52)], fill=(255, 255, 255, 200), width=3)
    label_panel(img, kanji, label, desc, i + 1, side, enter=clamp(p / 0.22))
    return img


# ---------------------------------------------------------------- timeline
SCENES = [
    ("cold", 3.0, scene_cold, (255, 255, 255)),
    ("moon", 2.2, scene_moon, (214, 16, 42)),
    ("sigil", 2.0, scene_sigil, (142, 70, 214)),
    ("blackflash", 2.0, scene_black_flash, (255, 255, 255)),
]
for _i in range(len(FEATURES)):
    SCENES.append((f"f{_i}", 1.95, (lambda i: lambda p, dur: scene_feature(i, p, dur))(_i),
                   (214, 16, 42)))
SCENES.append(("finale", 4.6, scene_finale, (214, 16, 42)))

TOTAL = sum(s[1] for s in SCENES)
FRAMES = int(round(TOTAL * FPS))


def main():
    preview = "--preview" in sys.argv
    n_preview = int(sys.argv[sys.argv.index("--preview") + 1]) if preview else 10
    every = max(1, FRAMES // max(1, n_preview))

    cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
        "-r", str(FPS), "-i", "-",
        "-i", str(MUSIC),
        "-filter_complex",
        "[1:a]atrim=0:%.2f,asetpts=PTS-STARTPTS,"
        "afade=t=in:st=0:d=0.6,afade=t=out:st=%.2f:d=1.8,"
        "volume=0.62,loudnorm=I=-15:TP=-1.2:LRA=8,aresample=48000[a]" % (TOTAL, TOTAL - 1.8),
        "-map", "0:v", "-map", "[a]",
        "-c:v", "libx264", "-crf", "18", "-preset", "medium",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
        "-movflags", "+faststart", "-t", "%.2f" % TOTAL, str(OUT),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)

    bounds, t = [], 0.0
    for s in SCENES:
        bounds.append(t)
        t += s[1]
    bounds.append(t)

    dumped = 0
    for f in range(FRAMES):
        now = f / FPS
        si = 0
        for i in range(len(SCENES)):
            if bounds[i] <= now < bounds[i + 1]:
                si = i
                break
        _, dur, fn, flash = SCENES[si]
        local = now - bounds[si]
        img = fn(local, dur)

        # impact flash on the cut (not on the very first frame)
        if si > 0 and local < 0.075:
            k = 1 - local / 0.075
            fl = Image.new("RGBA", (W, H), flash + (int(210 * k),))
            img = Image.alpha_composite(img, fl)
            s = 1.0 + 0.04 * k
            img = img.crop((int((img.width - img.width / s) / 2),
                            int((img.height - img.height / s) / 2),
                            int((img.width + img.width / s) / 2),
                            int((img.height + img.height / s) / 2))).resize((W, H), Image.LANCZOS)

        rgb = finish(img, now)
        if preview and f % every == 0 and dumped < n_preview:
            (PROMO / "work").mkdir(parents=True, exist_ok=True)
            rgb.save(PROMO / "work" / f"jjk-{dumped:02d}-{f:04d}.png")
            dumped += 1
        proc.stdin.write(rgb.tobytes())
        if f % 120 == 0:
            print(f"\r{f}/{FRAMES}", end="", flush=True)

    proc.stdin.close()
    proc.wait()
    print(f"\nWrote {OUT} · {TOTAL:.1f}s · {FRAMES} frames")


if __name__ == "__main__":
    main()
