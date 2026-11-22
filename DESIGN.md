# Cue editor redesign — design plan

## Direction selected: Studio Dark

A compact, floating desktop editor in a strict dark monochrome system. The app sits inside a
rounded frame (#171717) on a near-black desktop (#0e0e0e), with #202020 panels, #303030 hairline
borders and #ededed ink. Compact 10-12px type, small consistent icons, dense but uncluttered
controls. No gradients on chrome, no decorative cards, no colour accents. Layout and interaction
follow a professional NLE; branding and copy stay Cue's own.

The editor's media canvas stays neutral dark so exported content remains readable against it.

## Layout

- 48px top bar: mark + project name (editable), undo/redo, project settings, autosave state, export.
- 56px left rail: Media, Audio, Text, Stickers, Effects, Transitions, Filters, Captions + Assistant.
- 272px contextual library panel (collapsible at 768, drawer at 390).
- Flexible centre: neutral dark canvas viewer, transport bar, contextual toolbar.
- 300px properties panel (collapsible at 768, drawer at 390).
- 280px multi-track timeline: ruler with zoom/snap, main video / video overlay / text / audio
  tracks (addable and renameable), draggable clips, trim handles, playhead, context menu,
  keyboard zoom and screen-reader announcements.

## Real functionality preserved and extended

Existing: import, sequential cuts, trim, split, duplicate, reorder, merge, undo/redo, canvas
preview, real-time MP4 export, assistant commands, local file safety.

Added as real behaviour (not mockups): project rename, autosave to IndexedDB/localStorage, element
overlays (text/sticker/caption/video/image) rendered in preview and export, audio layers with
volume/fades, per-clip transform/filter/speed/fade/volume, waveform peaks from decoded audio,
timeline zoom/snap/playhead drag/multi-select/context menu/drag from library/drop on lanes,
keyboard-accessible layers panel, clip selection/nudge and zoom shortcuts.
