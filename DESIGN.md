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

## Layout

- 220px app sidebar: mark, numbered nav, workspace links, AI status, no rounded status card.
- 48px top bar: mark + editable project name, undo/redo, project settings, autosave state, export.
- 56px left rail: Media, Audio, Text, Stickers, Effects, Transitions, Filters, AI Media,
  Colour, Reframe, Cutout, EditPilot, Captions + Assistant.
- 272px contextual library panel (collapsible at 768, drawer at 390).
- Flexible centre: neutral black canvas viewer, transport bar, contextual toolbar.
- 300px properties panel (collapsible at 768, drawer at 390).
- 280px multi-track timeline: ruler with zoom/snap, main video / video overlay / text /
  two audio tracks (addable and renameable), draggable clips, trim handles, playhead,
  context menu, keyboard zoom and screen-reader announcements.

The viewer stays neutral black so exported content remains readable against it.
Canvas overlays (selection handles, crop guides, caption previews) remain
light-on-dark because they are drawn over arbitrary user media.

## Real functionality

Import, sequential cuts, trim, split, duplicate, reorder, merge, undo/redo,
canvas preview, real-time WebM recording with local FFmpeg conversion to MP4,
assistant commands, BYOK AI media, frame tools and local file safety. Project
rename and autosave, element overlays, audio layers, per-clip FX, waveform peaks,
timeline zoom/snap/playhead drag/multi-select/context menu and keyboard
accessibility are all implemented behaviour, not mockups.
