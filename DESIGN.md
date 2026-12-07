# Cue editor design system

## Direction: Mono Dark

A flat, near-black interface in the spirit of the OpenCode website: one dark canvas,
hairline rules, monochrome ink and no decorative colour. The editor fills the viewport —
no floating frame, no rounded cards, no chrome gradients or shadows.

| Token | Value | Use |
| --- | --- | --- |
| `--color-app` | `#0c0c0c` | page background, input wells |
| `--color-surface` | `#141414` | panels, clips, cards |
| `--color-panel` | `#101010` | sidebars and top bars |
| `--color-subtle` | `#1e1e1e` | hover / active fills |
| `--color-line` | `#262626` | hairline borders |
| `--color-ink` | `#f5f5f5` | primary text, icons, inverted fills |
| `--color-secondary` | `#a1a1a6` | secondary text |
| `--color-mute` | `#8b8b90` | tertiary text, metadata |
| `--color-viewer` | `#000000` | neutral media canvas |
| `--color-danger` | `#f87171` | destructive actions |

Corner radius is 2px on controls, tiles and clips; circular dots and slider thumbs keep
`rounded-full`. Borders are 1px and do not brighten into coloured accents. Focus rings use
`--color-focus`. The high-contrast preference stays dark with white borders and a 3px focus ring.

### Typography

Geist Sans for UI; Geist Mono for timecodes, file metadata and the numbered sidebar nav
(`[01] … [05]`). Compact 10–12px type in the editor, 13px in the app sidebar. Copy stays Cue's own.

### Motion

One motion token, `--ease-snappy` (`cubic-bezier(0.2, 0, 0, 1)`), drives every
pointer response: hovers settle in ~110ms, presses compress to ~90ms and add a
small `scale` (0.94–0.97) so clicks feel mechanical rather than floaty. The
tool-rail's active indicator grows out of the left edge (`cue-rise-in`); slider
thumbs swell while held; library frames zoom 1.03 inside their tiles on hover.
Reduced-motion preferences (system and in-app) collapse all of it to instant.

## Layout

- 220px app sidebar: mark, numbered nav, workspace links, AI status, no rounded status card.
- 48px top bar: mark + editable project name, undo/redo, project settings, autosave state, export.
- Horizontal tool strip under the top bar (icon-only below 2xl, icon + label above):
  all 19 tools in five divided families — see Motion and the strip note below.
- 272px contextual library panel (collapsible at 768, drawer at 390).
- Flexible centre: neutral black canvas viewer, transport bar, contextual toolbar.
- 300px properties panel (collapsible at 768, drawer at 390).
- 280px multi-track timeline: ruler with zoom/snap, main video / video overlay / text /
  two audio tracks (addable and renameable), draggable clips, trim handles, playhead,
  context menu, keyboard zoom and screen-reader announcements. Zoom is stored as a
  multiple of the fit scale (1× = the whole project across the panel), never a fixed
  pixels-per-second range, and the footer reads out how much of the project is visible.
  Zooming out runs to 0.2× past fit so one long clip on a short project can still be
  shrunk to a glanceable size. A single clip dropped on a lane lands as a short
  `DEFAULT_CLIP_SECONDS` block — never a source-length block that fills the panel.

The viewer stays neutral black so exported content remains readable against it.
Canvas overlays (selection handles, crop guides, caption previews) remain
light-on-dark because they are drawn over arbitrary user media.

The editor navigation is one horizontal navbar under the header, in two labelled
groups: the 15 manual tools — source material (Media/Audio/Music/Voice), style
(Text/Stickers/Effects/Transitions/Filters/Colour) and finishing (Cutout/
Reframe/Captions/AI Media/Find) — then the AI surfaces (Assistant, Edits, Clips,
Style, Brief), set apart by a hairline and an accent label so the two families
never read as one long list of equals. Labels shrink to icons under `2xl` and
the bar scrolls horizontally rather than wrapping. Selecting an item shows
exactly one surface in the left panel at full height: no nested strips, no
stacked sections competing for the panel's 272px. The chat composer stays the
only text input for language — a request typed there can select a style, which
then appears in Style with a re-apply button rather than a second "describe"
box.
The active tool reads as a tab: subtle fill plus a 2px ink underline, never a
colour. Timeline clips keep their label only when the clip is at least 44px
wide; thumbnails sit under a top scrim (60% black → transparent) so names stay
legible over bright footage, and selection lifts thumbnail and waveform
brightness instead of adding colour. The zoom label never repeats itself: at
fit it reads `5:06 · fit`, zoomed in it reads `42.0s of 5:06`, zoomed out past fit it
reads `0.5× out`, and the `×` factor appears only when zoomed.

## Landing page

The landing page (`components/Landing.tsx`) is the same Mono Dark system, used as a page
instead of a shell: one dark canvas, hairline rules, mono meta, no decorative colour and no
photography. Every visual is live HTML built from the product's own material.

- **Hero.** An asymmetric split: the promise, one sub, one primary and one secondary action
  on the left; a pure-CSS miniature of the real editor (top bar, tool rail, viewer,
  transport, assistant, timeline) on the right, vertically centred against the copy. The
  hero gets its own wrap (1280) because the app view is wider than the page's content column.
- **Signature.** The page is a timeline. One playhead runs across the hero as you scroll and
  reads out its position as a timecode (`00:07.3 / 00:21.5`), the same readout the transport
  bar carries. It is `transform`-only, one `requestAnimationFrame` per scroll, and hidden
  below `md`.
- **One texture.** A waveform lane in mono glyphs under the hero copy, generated by pure
  index math so the server and client renders match exactly. It replaces any background
  grain: no glow washes, no glyph noise fields, no glass.
- **Sections.** Numbered labels in mono sentence case (`01 Auto edits`…), left-aligned
  headlines, and cards that are one flat surface a step above the page with a hairline —
  hover changes the border only, nothing lifts. The miniature timelines inside the
  auto-edit cards are recessed wells with clips a step above them, the way the real
  timeline reads.
- **Chrome.** The nav starts transparent over the hero and becomes a solid panel with a
  hairline once the page moves. Buttons are flat fills with 8px corners — no pill gradients,
  no sheen sweep. Below `md` the links collapse into one Sections disclosure that lists the
  anchors plus the editor, quick editor and source.

## Real functionality

Import, sequential cuts, trim, split, duplicate, reorder, merge, undo/redo,
canvas preview, real-time WebM recording with local FFmpeg conversion to MP4,
assistant commands, BYOK AI media, frame tools and local file safety. Project
rename and autosave, element overlays, audio layers, per-clip FX, waveform peaks,
timeline zoom/snap/playhead drag/multi-select/context menu and keyboard
accessibility are all implemented behaviour, not mockups.
