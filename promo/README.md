# Promo assets

The launch clip for the README and social posts, plus the material it was built from.

| File | What it is |
| --- | --- |
| `jjk-edit.mp4` | Master — 1920×1080, 30 fps, 29.4 s, H.264 + AAC (11 MB) |
| `jjk-edit-web.mp4` | README/web copy — 1280×720, same content (2.5 MB) |
| `jjk.py` | Renderer: hand-built motion graphics + feature beats → ffmpeg |
| `shots/` | App screenshots captured from a real session (also copied into `docs/`) |
| `audio/holst-mars.ogg` | Music bed |
| `work/` | Preview frames — safe to delete (`rm -rf promo/work`) |

## What the clip is

A "cursed cut" in the visual language of *Jujutsu Kaisen* — blood moon, cursed
sigils, black-flash impact frames, speed lines, displaced type — built entirely
in the renderer (no copyrighted footage). The product is cut into it as eight
feature beats: **timeline, assistant, style, brief → cut, music, voice,
composite, export.** Each still is cropped to the interface that the label is
talking about, so the clip has to *show* the feature, not just name it.

## Re-render

```bash
# capture fresh shots into promo/shots/ from a running server first
python3 promo/jjk.py                 # writes promo/jjk-edit.mp4
ffmpeg -i promo/jjk-edit.mp4 -vf scale=1280:-2 -c:v libx264 -crf 25 \
  -c:a aac -b:a 128k -movflags +faststart promo/jjk-edit-web.mp4
```

`python3 promo/jjk.py --preview 12` dumps twelve stills spread across the cut
into `promo/work/` instead of encoding — the fast way to check wording or timing.

## Music

`audio/holst-mars.ogg` — *The Planets, Op. 32 — I. Mars, the Bringer of War*
(Gustav Holst), **CC0 / public domain** recording from Wikimedia Commons.
The composition is public domain. No attribution is required, but crediting
Holst is good practice wherever the clip is published.
