# Promo assets

The launch clip for the README and social posts, plus the material it was built from.

| File | What it is |
| --- | --- |
| `jjk-edit.mp4` | Master — 1920×1080, 30 fps, 29.4 s, H.264 + AAC (~53 MB) |
| `jjk-edit-web.mp4` | README/web copy — 1280×720, same content (~4.9 MB) |
| `jjk.py` | Renderer: JJK character cards + live UI beats → ffmpeg |
| `jjk/` | Character render art (`gojo`, `sukuna`, `yuji`, `megumi`, `nobara`) |
| `shots3/` | App screenshots captured from a real 1440×900 session |
| `shots/` | Older screenshot set, kept as a fallback |
| `audio/Monkeys_Spinning_Monkeys.mp3` | Older draft bed — Kevin MacLeod, "Monkeys Spinning Monkeys" (CC BY), superseded |
| `audio/Sneaky_Snitch.mp3` | Older draft bed — Kevin MacLeod, "Sneaky Snitch" (CC BY), superseded |
| `audio/Fluffing_a_Duck.mp3` | Older draft bed — Kevin MacLeod, "Fluffing a Duck" (CC BY), superseded |
| `audio/trailer.flac` | Older draft bed — "Raspberrymusic – Aliens" (CC BY), superseded |
| `work/` | Preview frames + downloaded music-library tracks — safe to delete (`rm -rf promo/work`) |

## What the clip is

A *Jujutsu Kaisen*-styled cut in three movements:

1. **Stamp → character cards.** A 呪 stamp, then Gojo / Sukuna / Yuji cards with
   kanji, chroma-split outlines, speed lines and black-flash impact frames.
2. **Eight feature beats**, each on a real screen from a live Cue session —
   **timeline, assistant, style, brief → cut, music, voice, captions, export.**
   The camera pushes into the exact panel the label is talking about, a moving
   `LIVE UI` reticle boxes it, and the beat ends on a slash wipe. This is the
   part that matters: the clip *shows* the feature instead of naming it.
3. **Montage → CUE.** Domain-expansion flashes, a white CUE slam, the
   "make the edit" line, then the repo card.

The character art is public promotional render art (AniList / JJK Wiki), **not
episode footage** — there is no copyrighted video in the cut. Type, sigils,
impact frames and transitions are drawn by the renderer.

## Re-render

```bash
# capture fresh shots into promo/shots3/ from a running server first
python3 promo/jjk.py                 # writes promo/jjk-edit.mp4
ffmpeg -i promo/jjk-edit.mp4 -vf scale=1280:-2 -c:v libx264 -crf 29 \
  -preset medium -c:a aac -b:a 128k -ar 48000 \
  -movflags +faststart promo/jjk-edit-web.mp4
```

`python3 promo/jjk.py --preview 12` dumps twelve stills spread across the cut
into `promo/work/` instead of encoding — the fast way to check wording or timing.
A full render takes ~15 minutes on a laptop.

## Music

The cut uses a track pulled straight from Cue's own **music library API**:
`promo/work/track_long.mp3` — "La La La song (Electronic beat time and dream
sequence)" by Lorenzo's Music (CC BY-SA 3.0, via Openverse/Jamendo). It was
fetched from `http://localhost:3200/api/music/trending?view=licensed` and every
cut is snapped to a detected onset in that track so the edit lands on the beat.
Synthesized SFX were removed — the cut rides on the music alone.

The earlier Kevin MacLeod beds and "Raspberrymusic – Aliens" draft are no
longer part of the cut.

> The track is CC BY-SA 3.0 — attribution is required wherever the clip is
> published:
> *Music: Lorenzo's Music — "La La La song (Electronic beat time and dream
> sequence)" (CC BY-SA 3.0), via Openverse / Jamendo.*
