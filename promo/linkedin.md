# LinkedIn copy

## Main post

I built Cue — a video editor that runs entirely in your browser. No account, no
upload, no render farm: your footage is decoded, cut and exported on your own
machine. Cue's server never receives a single media byte.

So I made it prove it. The clip below is a 30-second "cursed cut" in Jujutsu
Kaisen colours — character cards, impact frames, type on the beat — with every
Cue feature landing on a real screen from a live session: the multitrack
timeline, plain-language edits, style rebuild, Brief → cut, licensed music,
voiceover with timed captions, compositing, and a real MP4 out.

The part I care about: chat and the toolbar drive the same undoable engine. You
can type "add a dissolve between every clip" or "make clip 1 warmer", or just
drag the timeline — either way it's one edit, one undo, no second code path. The
local planner works with no API key; providers are optional BYOK.

Stack: Next.js 16, React 19, TypeScript, Tailwind, LangGraph, FFmpeg.wasm.

It's MIT-licensed and I'd love help. Sharp edges, edge cases, new provider
adapters, docs, accessibility, or a second pair of eyes on the export path —
issues and PRs are exactly what I'm looking for. If it breaks on your machine,
that's a great first issue.

Repo → https://github.com/emminence-00/cue

---

## Short version (character-limited box)

I built Cue — a browser-only video editor. Your footage never leaves your
machine. Type what you want or work the timeline by hand; both drive the same
undoable engine. Brief → cut turns a topic into a full cut, and it exports a
real MP4. The clip is a 30s JJK-styled cut with every feature shown on a real
screen.

MIT-licensed and looking for contributors — bugs, edge cases, providers, docs.
→ https://github.com/emminence-00/cue

---

## Notes

- Attach `promo/jjk-edit-web.mp4` to the post (or the 1080p master if the
  platform allows it).
- Music: **Kevin MacLeod — "Monkeys Spinning Monkeys"** (CC BY, via
  incompetech.com). Attribution is required — keep the credit line in the post
  or comments.
- Character art is public promotional render art, not episode footage; all
  motion graphics are original, so there is no anime footage copyright claim.
  It is a fan-styled edit, not an official Jujutsu Kaisen product.
