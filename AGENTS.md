<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Cue — operating manual for AI agents

This is the entry point for any agent working in this repository. Read it before changing code.

Other docs, by purpose:

| File | Use it for |
| --- | --- |
| `README.md` | Product behaviour, feature inventory, keyboard shortcuts, provider setup, current limits |
| `DESIGN.md` | The "Mono Dark" visual system, layout dimensions, interaction model |
| `lib/ffmpeg/README.md` | The client-only FFmpeg.wasm renderer contract and wiring plan |
| `.env.example` | Every supported environment variable, with safe defaults |

Only the fenced block above is managed by `next dev`; everything below this line is project-owned and safe to edit.

---

## 1. What Cue is

Cue is a **browser-only AI video editor**. The user imports media locally, describes an edit in plain language (or drives the timeline by hand), and Cue rebuilds the timeline in the browser. Cue's server never receives media bytes. The optional **AI Media** panel is the deliberate exception: an explicit button sends a selected still/frame directly from the browser to a user-chosen provider. AI features are **BYOK / optional** — the deterministic local planner and every local tool must work with no key configured.

Stack: Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, LangGraph (`@langchain/langgraph`), FFmpeg.wasm for MP4 export. Editor runs at `http://localhost:3200`.

## 2. Non-negotiable rules

1. **Media bytes stay in the browser.** Server routes may see search queries, metadata, and signed/proxied URLs — never the user's files. Proxies must allowlist hosts, validate redirects, and block loopback/IP literals. The only outbound image transfer is an explicit AI Media operation, browser → provider, with an in-memory key and no Cue route involved.
2. **One reducer, two surfaces.** Chat commands and toolbar buttons both dispatch `EditorAction`s into `lib/editor/reducer.ts`. Do not add a second mutation path or mutate `EditorCore` in place.
3. **Edits are undoable.** Group multi-step operations as one `batch` or one `replaceCore`. Non-editing state (seek, selection, playing) must not be recorded in undo history.
4. **Offline-first.** Any new AI feature needs a deterministic local fallback. A missing key or failed provider degrades gracefully; it never blocks editing.
5. **No secrets in the repo.** Keys live in `.env.local` (gitignored), in `.cue/ai-config.json` (gitignored, server-only), or are entered in `/settings`. Never log key material.
6. **This is Next.js 16.** Check `node_modules/next/dist/docs/` before writing framework code. Do not assume Pages Router APIs, old `next/image` config, or webpack-by-default behaviour.
7. **Follow the design system.** Read `DESIGN.md` before touching layout or styling: Mono Dark monochrome, compact type, no gradients on chrome, no decorative cards.

## 3. Run, build, verify

```bash
npm install
npm run dev     # next dev --webpack -p 3200
npm run build   # next build --webpack
npm run start   # next start -p 3200
```

`--webpack` is deliberate: the older FFmpeg helper module still contains a runtime worker URL Turbopack cannot resolve. Do not "modernise" it away without fixing that module first. The MP4 export uses its own worker under `public/ffmpeg/`.

Sanity checks after a change:

- `npm run build` must pass (this is also the TypeScript check).
- Exercise the feature in a browser at `localhost:3200` with **no API key** configured.
- Confirm one undo reverses the whole change.
- Check keyboard use: `?` shortcut dialog, `T` timeline, `S` split, `Esc` deselect — and that typing in chat/fields does not trigger shortcuts.
- Confirm nothing sensitive was added to git (`git status`, `git diff --cached`).

## 4. Architecture map

```
app/
  page.tsx                 /            editor shell (opens straight into the editor)
  editor/page.tsx          /editor      AI Editor, style-reference panel active
  quick/page.tsx           /quick       plain manual editor
  settings/page.tsx        /settings    provider keys, shortcuts, canvas, templates
  templates/…              .cue project/template library
  api/assistant/           LangGraph chat endpoint
  api/style/decode/        optional BYOK style-recipe decoding
  api/reference/           link resolve, media proxy, profile interpretation, YouTube
  api/assets/              stock search, sources, download proxy
  api/voice/               BYOK speech + ElevenLabs voice list
  api/ai|status|settings|media/image/   misc status/config/image helpers
components/
  VideoEditor.tsx          orchestrator: playback, canvas, import, export, chat state
  EditorTimeline.tsx       tracks, trim handles, toolbar, zoom, context menu
  ChatPanel.tsx            assistant UI, suggestions, action cards
  ReferencePanel.tsx       reference link/file → decode → rebuild
  AssetSearch.tsx          Find panel for licensed stock media
  MotionCatalog.tsx        motion/effect catalogue UI
  AppShell.tsx             top bar, tool rail, panel frame
  editor/                  CanvasStage, PropertiesPanel, Sidebar, Color/Cutout/FrameTools/
                           AIMedia/Voice/Pilot/Library panels, ui primitives
lib/
  quick.ts                 media types, timeline math, drawing, MIME helpers
  cloudMedia.ts            browser-direct BYOK image adapters (remove.bg, Stability, OpenAI)
  editor/                  state machine, render, effects, storage, shortcuts, prefs
  assistant/               command vocabulary, local planner, LangGraph, verification
  style/                   named editing grammars: decode → validate → apply
  reference/               link handling, frame analysis, rebuild, quick edits
  voice/                   speech providers, caption timing, browser capture
  assets/                  free-provider adapters and download allowlist
  ffmpeg/                  client-only renderer (see its own README)
  ai.ts, ai-config.ts      BYOK provider adapters and local server-side config
  templates.ts, motion-catalog.ts, types.ts
scripts/                   offline generators (e.g. motion catalogue)
public/ffmpeg/             same-origin single-threaded FFmpeg core
public/skit/               bundled demo project/media
```

## 5. The data model

`lib/editor/types.ts` is the contract. Know these three shapes:

- **`EditorCore`** — the whole edit: `clips`, `segments`, `elements`, `audioLayers`, `tracks`, `markers`, `keyframes`, `transitions`, selection, `playhead`, `aspect` (incl. custom width/height), `inPoint`/`outPoint`, `projectName`.
- **`EditorAction`** — a discriminated union of every mutation (`split`, `trim`, `addElement`, `setEffects`, `setTrackProps`, `replaceCore`, `batch`, `undo`, `redo`, …). Extend this to add a feature.
- **`EditorState`** — `{ past: EditorCore[]; present: EditorCore; future: EditorCore[] }`. Undo history holds only editing changes.

Media bytes are **not** in `EditorCore`. Clips carry ids and metadata; the actual `File`/blobs live in IndexedDB (`lib/editor/storage.ts`). A `.cue` project file packs both together (`lib/editor/projectFile.ts`).

Coordinates: element `x`/`y` are normalised `0..1` of the frame; `fontSize` is relative to frame height. Timeline times are seconds.

## 6. Feature pipelines

### Assistant chat (typed commands)
```
UI / ChatPanel ──► POST /api/assistant ──► lib/assistant/graph.ts
   START → prepare ─┬─ discover → search ─┐
                    ├─ search ────────────┼→ generate → verify ─┬→ END
                    └─────────────────────┘        │             ├→ retry → generate
                                                   └→ fallback ──┘
   ▼
AssistantCommand[] ──► lib/assistant/commands.ts (bounds checks)
                   ──► lib/assistant/media.ts (download/decode stock, one batch)
                   ──► editor reducer ──► undoable edit
```
`prepare` always builds a local plan + media-bin inventory, so every path yields a usable reply. `verify` validates commands against the current snapshot. `useAsset` commands are resolved in-browser into ordinary local clips. The model receives timeline **metadata only**.

The command vocabulary in `lib/assistant/{types,commands,local,prompt}.ts` now covers every local finishing tool, not just trimming: `chromaKey`/`cutoutMask`/`clearCutout` (canvas cutouts), `transition`/`removeTransition`, `effect`, `keyframe`/`animate`, `flags` (freeze/reverse/loop/speed ramp), `grade`, `reframe`/`stabilize`, `blend`, `audioFX`, `marker` and `removeRange`. Each maps to an existing `EditorAction` (one reducer, two surfaces); `removeRange` is a reducer action that lifts a timeline span and closes the gap. Every command must also be understood by the offline planner in `local.ts` and documented in `ASSISTANT_SYSTEM`, or `verify` will reject model replies. Keep describing cutout/grade/reframe/stabilisation as deterministic heuristics, never AI vision.

### Style prompts (describe it, get the edit)
`lib/style/{types,catalog,decode,validate,apply}.ts` — a typed request is matched against named grammars (Beluga/Discord, Hype Short, Cinematic Vlog, True Crime, Lo-fi) plus explicit modifiers, shown as a readback, then applied as one `replaceCore`. Unknown styles can be decoded by `/api/style/decode` when a key exists. Text only — no media sent.

### Reference style decode
`lib/reference/link.ts` → `/api/reference` (resolve + same-origin proxy) → `analyze.ts` (sample ≤72 frames locally: cuts, pace, palette, grade, captions, contact sheet) → `buildRebuild` (`replaceCore`). Social sites often block link playback: the local-file drop path is the reliable one. `/api/reference/interpret` optionally names the style from the numbers.

### Voice
`lib/voice/*` + `/api/voice` — ElevenLabs / OpenAI / Gemini / browser voice. Generates a real audio clip with timed captions. All TTS settings are user-submitted text; no media uploaded. Speech keys may come from `.env.local` or `/settings` (saved server-side in `.cue/ai-config.json`, never returned to the browser); saved keys take precedence.

### Cloud media (optional BYOK)

`lib/cloudMedia.ts` + `components/editor/AIMediaPanel.tsx` — real model calls sent browser-direct to remove.bg, Stability AI and OpenAI Images. Keys live only in React state; no Cue route sees a key or image byte. Every operation is explicit and disclosed; results are decoded by `prepareMediaFile` and inserted as one `batch`. Missing keys disable only the cloud buttons. Do not add automatic uploads or persist these keys.

### Export
Canvas `captureStream()` + WebAudio + `MediaRecorder`, with FFmpeg.wasm for MP4 (H.264/AAC). Renders in real time; first export loads a ~31 MB local core. The `lib/ffmpeg/` layer is a separate, dependency-light renderer contract documented in its own README — do not assume it is the live export path.

## 7. Playbooks

**Add an editing operation**
1. Add the variant to `EditorAction` and handle it in `lib/editor/reducer.ts` (pure, with bounds checks).
2. Wire toolbar/UI in `EditorTimeline.tsx` or a panel.
3. Expose it to the assistant: type in `lib/assistant/types.ts`, resolver in `commands.ts`, phrase in `local.ts`, documentation in `prompt.ts`, and an action card in `ChatPanel.tsx`.
Because both surfaces share the reducer, one implementation serves chat and toolbar.

**Add a stock media provider**
Add an adapter in `lib/assets/providers.ts`, metadata in `lib/assets.ts`, any URL to the allowlist in `lib/assets/registry.ts`, and a row in the Find panel + `.env.example` + README provider table. Keep downloads behind `/api/assets/download`.

**Add a tool panel**
Follow `components/editor/` patterns: a focused panel component, state owned by `VideoEditor.tsx` (or a dedicated hook like `useReferenceStudio`), and a tool-rail entry in `AppShell.tsx`/`Sidebar.tsx`. Preserve padding, 10–12px type, and the Mono Dark system from `DESIGN.md`.

**Change export/FFmpeg**
Read `lib/ffmpeg/README.md` first. Keep execution client-only unless explicitly changing the documented `server-worker` mode. Remember `NEXT_PUBLIC_FFMPEG_CORE_BASE` and the opt-in `FFMPEG_MULTITHREAD=1` isolation headers.

## 8. Conventions and traps

- Use the `@/` path alias for imports (see `tsconfig.json`).
- Prefer typed, serialisable data crossing client/server boundaries; no functions or DOM objects.
- Keep helpers that must run on both server and client DOM-free (`lib/assistant/assets.ts` is the model).
- Validate every model-written or user-supplied number (times, indices, ids, resolutions 64–7680px) before dispatch — `verify` and `validate.ts` exist for this.
- `replaceCore` is for whole-timeline rebuilds (style/rebuild/templates); `batch` groups smaller edits. Both are single undo steps.
- Built-in tracks (`v1`, `v2`, `t1`, `a1`, `a2`) cannot be removed; `defaultTracks()` also upgrades older saved projects.
- `.cue` files are editable project files; exported videos keep normal `.webm`/`.mp4` extensions.
- Caption timing is word-accurate only with ElevenLabs; other providers estimate from script length.
- Beat detection, cutout, grade, reframe and stabilisation are deterministic canvas/CSS heuristics, not trained models. Do not describe them as AI vision.
- `next dev` rewrites only the managed AGENTS.md block; do not fight it.
- Keep `.taste-skill/` output and its gate reports out of product code unless you are doing a design pass.

## 9. Definition of done

- [ ] Build/typecheck passes with `npm run build`.
- [ ] Feature works with **no** API key (local path), and degrades cleanly with a bad key.
- [ ] Change is undoable and persists correctly (localStorage + IndexedDB).
- [ ] Privacy invariant holds: no media bytes sent to any server route.
- [ ] Keyboard accessible; shortcuts don't fire while typing; screen-reader announcement where relevant.
- [ ] `README.md` updated if user-visible behaviour changed; `AGENTS.md`/`DESIGN.md` updated if architecture/design changed.
- [ ] No secrets, generated build output, or large binaries added unintentionally.
