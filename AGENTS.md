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

1. **Media bytes stay in the browser.** Server routes may see search queries, metadata, and signed/proxied URLs — never the user's files. Proxies must allowlist hosts, validate redirects, and block loopback/IP literals. The deliberate exceptions are explicit, browser → provider operations with in-memory keys and **no Cue route**: AI Media (a still/frame), **AI Media → Describe clip** (a still/frame to Gemini; only the text reply comes back) and **Music → From clip** (a 12-second local WAV sample to Gemini). The clip importer transits third-party bytes through `/api/assets/download` exactly like every stock download: registered URLs only, never the user's own files. `/api/music/extract` is the one server-side download-and-encode step (yt-dlp + ffmpeg into `os.tmpdir()`), opt-in per track, streamed once, temp file deleted, and platform-owned by the user's own Spotify key. Viral sounds in the Music tool are discovery-only — never proxy, download or import their platform-owned audio.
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
  api/clips/resolve/       YouTube/TikTok post → allowlisted media URL for the clip importer
  api/assets/              stock search, sources, download proxy
  api/sfx/search/          CC0 free-sfx-library search (Effects shelf + the assistant)
  api/voice/               BYOK speech + ElevenLabs voice list
  api/music/trending/      licensed charts + viral sound discovery feed
  api/music/extract/      Spotify track → yt-dlp + ffmpeg mp3, streamed once, temp file deleted
  api/ai|status|settings|media/image/   misc status/config/image helpers
components/
  VideoEditor.tsx          orchestrator: playback, canvas, import, export, chat state
  EditorTimeline.tsx       tracks, trim handles, toolbar, zoom, context menu
  ChatPanel.tsx            assistant UI, suggestions, action cards
  ReferencePanel.tsx       reference link/file → decode → rebuild (rendered inside the Assistant panel)
  AssetSearch.tsx          Find panel for licensed stock media
  MusicLibrary.tsx         Music tool: trending, viral sounds, AI detect / extract
  MotionCatalog.tsx        motion/effect catalogue UI
  AppShell.tsx             top bar, tool rail, panel frame
  editor/                  CanvasStage, PropertiesPanel, Sidebar, Color/Cutout/FrameTools/
                           AIMedia/Voice/Assistant/Brief/Library panels, ui primitives
lib/
  quick.ts                 media types, timeline math, drawing, MIME helpers
  cloudMedia.ts            browser-direct BYOK image adapters (remove.bg, Stability, OpenAI)
  editor/                  state machine, render, effects, counter, storage, shortcuts, prefs
  assistant/               command vocabulary, local planner, LangGraph, verification
  style/                   named editing grammars: decode → validate → apply
  reference/               link handling, frame analysis, rebuild, quick edits
  clips/                   social-link clip import: resolve, stills, cut map, shot sheet
  replay/                  browser-local exact replay: audio/visual analysis → editable recipe → one replaceCore
  voice/                   speech providers, caption timing, browser capture
  sfx/                     CC0 free-sfx-library catalogue: fetch, parse, rank, allowlist
  assets/                  free-provider adapters and download allowlist
  music/                   types, feed aggregation, browser-direct AI detection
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
`prepare` always builds a local plan + media-bin inventory, so every path yields a usable reply. `verify` validates commands against the current snapshot. A model reply with **no commands** falls back to the local plan (via the `usable` flag) instead of returning a clarifying question that edits nothing. `callJson`'s provider fetch is capped by `AI_TIMEOUT_MS` (default 40s, overridable in `.env.local`) so a slow provider degrades to the local planner rather than hanging the UI. `useAsset` commands are resolved in-browser into ordinary local clips. The model receives timeline **metadata only**.

Topic requests — "make a 5 minute video on X" — are WHOLE-CUT requests: both `local.ts` (`wantsWholeCut`) and the model prompt return a single `buildBrief` command, which `media.ts` resolves by POSTing `/api/brief` and running `buildBrief` (beats → licensed stills per beat → Ken Burns + dissolves + captions [+ music]) as ONE batch. A bare topic with no runtime defaults to 60s; no topic asks for one instead of guessing. Free providers carry little footage of named people and places, so a fruitless **video** search falls back to **image** stills (both in `search` and in `media.ts`). Free providers carry little footage of named people and places, so a fruitless **video** search falls back to **image** stills (both in `search` and in `media.ts`); the model prompt must then say plainly that stills+captions were laid down and that new footage cannot be generated. One reply may dispatch up to `MAX_REPLY_COMMANDS` (24); anything beyond is trimmed and noted, never silently dropped.

Mobile layout: below the `md` breakpoint the editor uses Media / Timeline / Properties / Assistant tabs, and the Media tab hosts a labelled, scrollable tool row (never the desktop icon-only rail — it made Music/Effects/Transitions undiscoverable). Undo/Redo and Editor settings must stay visible at every size; Editor settings links to `/settings` for AI keys.

The command vocabulary in `lib/assistant/{types,commands,local,prompt}.ts` now covers every local finishing tool, not just trimming: `chromaKey`/`cutoutMask`/`clearCutout` (canvas cutouts), `transition`/`removeTransition`, `effect`, `keyframe`/`animate`, `counter` (an animated number), `flags` (freeze/reverse/loop/speed ramp), `grade`, `reframe`/`stabilize`, `blend`, `audioFX`, `marker` and `removeRange`. Each maps to an existing `EditorAction` (one reducer, two surfaces); `removeRange` is a reducer action that lifts a timeline span and closes the gap. Every command must also be understood by the offline planner in `local.ts` and documented in `ASSISTANT_SYSTEM`, or `verify` will reject model replies. Keep describing cutout/grade/reframe/stabilisation as deterministic heuristics, never AI vision.

**Counters** (`lib/editor/counter.ts` + the `counter` command) are keyframe-driven animated numbers — "count from 1 to 10 with a pop", "$0 to 1,000,000 raised", "0 to 100 percent", "countdown from 10". The digits are ordinary keyframes under a new `counter` `KeyframeProperty`, so the feature adds no second rendering path: `drawElement` asks `elementCounterText` for the text and falls back to the element's own text when no counter frames exist. `CounterFormat` on the element carries prefix/suffix/decimals/grouping; `buildCounterKeyframes` emits the count plus optional per-step pulses (`pop`/`slam`/`glow` = scale/brightness keyframes), capping the count at 40 keyframes with odometer-style round increments so huge counts stay small. The resolver in `commands.ts` uses a named/selected text element or creates one, extends it to cover the count window, drops the previous count's frames first, and lands the whole thing as ONE `batch` (one undo step). `local.ts` parses the phrases offline; `PropertiesExtras.tsx` exposes the same builder as Properties → Counter. `.probe/counter-integration.ts` checks planner → resolver → reducer → render text.

**Whole-video requests** (in `local.ts` `effectiveTargets`, mirrored by a `prompt.ts` rule): "grade everything", "make the whole video warmer", "make it blue" fan one command out to every clip. Targets in commands are **1-based clip numbers** (`findSegment` does `target - 1`) — fan-outs must emit `index + 1`, never the raw 0-based `item.index`. "it"/"this" only resolve to `"selected"` when something is actually selected, so a look request with an empty selection becomes a whole-video edit instead of a "select a clip first" dead end. `removeRange` never fans out (it is a timeline span, not per-clip), and the model path inherits the same behaviour because an empty model reply falls back to the local plan.

### Style prompts (describe it, get the edit)
`lib/style/{types,catalog,decode,validate,apply}.ts` — a typed request is matched against named grammars (Beluga/Discord, Hype Short, Cinematic Vlog, True Crime, Lo-fi) plus explicit modifiers, shown as a readback, then applied as one `replaceCore`. Unknown styles can be decoded by `/api/style/decode` when a key exists. Text only — no media sent.

### Reference style decode
`lib/reference/link.ts` → `/api/reference` (resolve + same-origin proxy) → `analyze.ts` (sample ≤72 frames locally: cuts, pace, palette, grade, captions, contact sheet) → `buildRebuild` (`replaceCore`). Social sites often block link playback: the local-file drop path is the reliable one. `/api/reference/interpret` optionally names the style from the numbers.

Local files also run `lib/replay/`: WebAudio beat grid + visual rhythm, frame-signal effect/overlay estimates, and `buildReplayCore`. Exact replay imports the reference itself as a `QClip` and produces one `replaceCore` with per-shot spans, beat/shot markers, decoded transitions and effects recorded **inactive**, and hidden overlay slots. Never enable decoded effects by default — the source frames already contain them.

### Voice
`lib/voice/*` + `/api/voice` — ElevenLabs / OpenAI / Gemini / browser voice. Generates a real audio clip with timed captions. All TTS settings are user-submitted text; no media uploaded. Speech keys may come from `.env.local` or `/settings` (saved server-side in `.cue/ai-config.json`, never returned to the browser); saved keys take precedence.

### Cloud media (optional BYOK)

`lib/cloudMedia.ts` + `components/editor/AIMediaPanel.tsx` — real model calls sent browser-direct to remove.bg, Stability AI and OpenAI Images. Keys live only in React state; no Cue route sees a key or image byte. Every operation is explicit and disclosed; results are decoded by `prepareMediaFile` and inserted as one `batch`. Missing keys disable only the cloud buttons. Do not add automatic uploads or persist these keys.

`lib/media/describe.ts` + the **Describe clip** section of the same panel — a deliberate third browser-direct exception: the selected image or preview frame goes to Gemini with an in-memory key, and the reply is one plain sentence stored as `QClip.description` via the existing `updateClip` action (a LIVE action, so it never enters undo history). Descriptions ride through `TimelineSnapshot.clips` and `assetDescriptors` into `buildAssetPrompt`, where the planner treats them as ground truth about clip contents for clip-picking only. Describing is always user-initiated, never automatic, and a clip without a description is judged by its metadata alone.

### Link clips (YouTube & TikTok)
`lib/clips/resolve.ts` + `app/api/clips/resolve/route.ts` + `lib/clips/{sample,import,studio}.ts` + `components/editor/ClipsPanel.tsx` (the **Clips** AI surface). Pipeline: resolve a public YouTube/TikTok post (TikTok's JSON endpoint, public Invidious streams for YouTube), register the final media URL in the asset allowlist, the browser pulls the bytes through `/api/assets/download` (never stored server-side), `prepareMediaFile` decodes it like a dropped file, `sampleStills` grabs one still every 10s (plus the opening frame, max 12), `detectSceneCuts` maps the post's own hard cuts, and with an in-memory Gemini key each still is described browser-direct (the Describe-clip exception; no key = the import still works). A compact **shot sheet** lands on the clip as `QClip.shotSheet` via `updateClip`, and shot markers as `addMarker`s, all in one `batch`. `buildAssetPrompt` prints the shot sheet per bin clip and `ASSISTANT_SYSTEM` treats it as ground truth about content *and* structure: split at the listed cut points, never mid-shot. The `importClip` assistant command runs the same pipeline (resolved in `media.ts` like `buildBrief`); the offline planner recognises "import this tiktok <url>" / "add this youtube short <url>" with no key. Links that also use copy/recreate wording stay with the reference studio, because that is a style copy, not an import. Caps: 300s, 55 MB, YouTube/TikTok only; platform refusals degrade to a note telling the user to drop the file.

### Music library
`lib/music/{types,trending,detect,spotify,extract}.ts` + `app/api/music/trending/route.ts` + `app/api/music/extract/route.ts` + `components/MusicLibrary.tsx`. Three views, one rail tool.

- **Trending:** with `SPOTIFY_CLIENT_ID` + `SPOTIFY_CLIENT_SECRET` the licensed view is Spotify (`lib/music/spotify.ts`: client-credentials token cache, Search API when a query is typed, new-releases/featured-playlists otherwise). Tracks carry `duration_ms`, `popularity` (shown as `PEAK <n>`) and a **peak window** (`peakWindow(duration)`: last 40% of the track, 12-60s, the highlight stretch an edit cuts to). **Add to A1** POSTs the Spotify uri to `/api/music/extract`, which runs `lib/music/extract.ts`: Spotify for metadata, `yt-dlp` (the `youtube-dl-exec` binary, `YT_DLP_PATH` to override) for the audio bytes, system `ffmpeg` (`FFMPEG_PATH` to override) for the tagged mp3 (title/artist/album/cover as attached_pic) written into `os.tmpdir()` and streamed back once, then deleted; one job per uri, temp files removed after streaming and on error. The client turns the mp3 into a `File` and calls the existing `onAddAudio`, so one add is one undoable batch on A1. Platform-owned rows are NEVER registered with `allowAssetUrls`; their audio only arrives through the extract route, and the row keeps **Find licensed match**. Without keys the view is exactly the old creator-safe feed: Jamendo (`JAMENDO_CLIENT_ID`, CC0/PD/CC BY(-SA) only) + Openverse audio, allowlisted and proxied through `/api/assets/download`.
- **Viral (discovery):** TikTok comes from the public `tikwm` feed (`region=XX&count=5`, no key, flaky and rate-limited); YouTube comes from `YOUTUBE_API_KEY` (`chart=mostPopular`, category 10). These produce `ViralSound[]` only — titles, covers, source links and a transient preview URL. **Never** add those URLs to the download allowlist or send them to `/api/assets/download`. "Find licensed match" copies the name into the licensed search.
- **From clip (AI + fallback):** `detectMusicFromClip` reads the clip blob, decodes a 12-second 16 kHz mono WAV locally (`decodeAudioData`, with a `MediaRecorder` capture fallback for MP4/MOV), then POSTs it browser-direct to Gemini with an in-memory key. `DetectedMusic.identified` requires a title *and* confidence >= 0.6; otherwise it is a mood/genre hint. Any missing key, decode error, provider error or low-confidence answer calls `onExtractAudio(clipId)`, which maps to `extractAudioFromClip` in `VideoEditor` → `addAudioLayer` (respecting the selected segment's `in`/`out`). No media or key ever reaches a Cue route.

The feed is cached in-process for 5 minutes (viral) / 10 minutes (licensed); `refresh=1` bypasses the read. Partial provider failures stay in `warnings` instead of failing the whole request. `TIKTOK_REGION` is the server-side default region.

`lib/music/sfx.ts` + `lib/sfx/library.ts` + `app/api/sfx/search/route.ts`, the Effects shelf. The library fetches and parses the CC0 free-sfx-library's `CATALOG.csv` (7,863 public-domain sounds; columns path, source, category, duration_s, sample_rate, channels, format, sha256), caches it in-process (30 min, stale preferred over empty) and ranks queries over filename tokens + category + source with a synonym table, short sounds first; every returned URL is registered in the asset allowlist so `/api/assets/download` serves it. `searchSfx` tries `/api/sfx/search` first and degrades to the Openverse audio search when the catalogue is unreachable, never a failed shelf. The assistant knows what each sound is: `ASSISTANT_SYSTEM` carries the situation guide (cut → whoosh/swipe, build → riser, punch-in → impact/pop, caption pop → pop, glitch → glitch, stop-and-go → vinyl scratch, beat → bass drop, UI/app demo → click, coin/pickup → coin/powerup, foley by name, room bed → ambience, payoff → applause) and `local.ts`'s `sfxRules` table maps the same phrases to `useAsset` placement "audio" commands with no key. `media.ts` sends audio queries to `/api/sfx/search` before `/api/assets/search`. Platform sounds stay discovery-only.

### Export
Canvas `captureStream()` + WebAudio + `MediaRecorder`, with FFmpeg.wasm for MP4 (H.264/AAC). Renders in real time; first export loads a ~31 MB local core. The `lib/ffmpeg/` layer is a separate, dependency-light renderer contract documented in its own README — do not assume it is the live export path.

## 7. Playbooks

**Add an editing operation**
1. Add the variant to `EditorAction` and handle it in `lib/editor/reducer.ts` (pure, with bounds checks).
2. Wire toolbar/UI in `EditorTimeline.tsx` or a panel.
3. Expose it to the assistant: type in `lib/assistant/types.ts`, resolver in `commands.ts`, phrase in `local.ts`, documentation in `prompt.ts`, and an action card in `ChatPanel.tsx`.
Because both surfaces share the reducer, one implementation serves chat and toolbar.

**Google Images** (`googleImages` in `providers.ts`): the official Custom Search JSON API — a metered Google product, never scraped. It needs `GOOGLE_API_KEY` **and** `GOOGLE_CSE_ID`, returns image results only, and filters the index to reuse licences via the `rights` parameter (`GOOGLE_IMAGES_RIGHTS`, default CC/PD). Its result URLs live on third-party hosts, so they are only downloadable because `searchAssets` registers every URL it returns in the short-lived allowlist (`registry.ts`) — the same trust model as Openverse. Never add a provider that bypasses that registration, and never fetch arbitrary user-supplied URLs.

**Add a stock media provider**
Add an adapter in `lib/assets/providers.ts`, metadata in `lib/assets.ts`, any URL to the allowlist in `lib/assets/registry.ts`, and a row in the Find panel + `.env.example` + README provider table. Keep downloads behind `/api/assets/download`.

**Add a music source**
Add an adapter in `lib/music/trending.ts` returning `MusicTrack` or `ViralSound`, keep licensed URLs in `allowAssetUrls` + `/api/assets/download`, add a collection to `lib/music/types.ts` when it maps to a mood, and update `MusicLibrary.tsx` + `.env.example` + README. Never route platform-owned viral audio into the import path.

**Add a tool panel**
Follow `components/editor/` patterns: a focused panel component, state owned by `VideoEditor.tsx` (or a dedicated hook like `useReferenceStudio`), and a navbar entry in `Sidebar.tsx`. Manual tools go in `TOOLS`; *language-driven* surfaces go in `ASSISTANT_TOOLS` and are rendered by `AssistantPanel` (which switches on the `surface` prop and shows exactly one panel at full height). Nothing is nested: no strip inside a strip, no stacked sections in one panel. Preserve padding, 10–12px type, and the Mono Dark system from `DESIGN.md`.

**Add a generation-style feature (e.g. Brief → cut)**
`lib/brief/{types,plan}.ts` + `app/api/brief/route.ts` (model beat planning — dense: ~1 beat per 5s, topped up when the model under-plans, cached in-process for 30 min — always falling back to the deterministic planner). `lib/brief/build.ts` fetches beats in parallel (3 workers) with a `providers=commons,openverse` shortlist for speed, claiming each chosen image URL BEFORE the download await so parallel workers never pick the same still (near-identical queries otherwise return the same Commons hit and read as a slideshow). Treatment per beat: cover with varied Ken Burns (push/pull/pan), a blurred backdrop (V2 overlay element — never a second V1 segment, which would stretch the timeline) for extreme aspect mismatches, a picture-in-picture accent every 4th beat, a quote card every 5th captioned beat, and designed captions — title / lower-third bar / centred quote — animated in with scale+opacity keyframes via `captionAnimation`. Transitions rotate dissolve/whip/zoom/slide; result is ONE `batch`. **Asset relevance is verified, not assumed** (`app/api/brief/verify/route.ts`): free image search matches WORDS, not meaning — "portrait" returns statues. Each candidate is scored by a vision model (NIM `nemotron-3.5-super-vl-120b-a12b`, key server-side) against the beat's query+caption, and `fetchBeat` skips anything under 0.45, walking to the next candidate; a failed check is permissive (0.5) so the build never stalls on the checker. Beats whose long shot-list phrase matches nothing fall back to 3-word slices. The summary line reports how many off-topic images were skipped. `lib/brief/script.ts` turns a pasted narration script into the same plan deterministically (scene timecodes → beat spans, narrator sentences → captions, the subject's name injected into every 3rd beat so real photos of the person appear, the closing on-screen quote as the final card, beats rescaled to hit the runtime exactly). + `lib/brief/build.ts` (browser: beat-by-beat `findStockAsset` → `/api/assets/download` proxy → `prepareMediaFile` → ONE `batch` action, so the whole cut is a single undo step). The planner must never invent facts about a real topic, must state plainly that new footage cannot be generated, and degrades to stills when free libraries hold no footage. `components/editor/BriefPanel.tsx` is the reference implementation.

**Change export/FFmpeg**
Read `lib/ffmpeg/README.md` first. Keep execution client-only unless explicitly changing the documented `server-worker` mode. Remember `NEXT_PUBLIC_FFMPEG_CORE_BASE` and the opt-in `FFMPEG_MULTITHREAD=1` isolation headers.

## 8. Conventions and traps

- Use the `@/` path alias for imports (see `tsconfig.json`).
- Prefer typed, serialisable data crossing client/server boundaries; no functions or DOM objects.
- Keep helpers that must run on both server and client DOM-free (`lib/assistant/assets.ts` is the model).
- Validate every model-written or user-supplied number (times, indices, ids, resolutions 64–7680px) before dispatch — `verify` and `validate.ts` exist for this.
- `replaceCore` is for whole-timeline rebuilds (style/rebuild/templates); `batch` groups smaller edits. Both are single undo steps.
- Every lane except the main sequence (`v1`) can be removed, built-in ones included. `removeTrack` moves its content to another lane of the same family and deletes it when there is none; `defaultTracks()` also upgrades older saved projects.
- A hidden lane renders and plays nowhere (canvas, preview audio, export); a locked lane (or a locked element) refuses drags, nudges and deletes on both the timeline and the canvas.
- `.cue` files are editable project files; exported videos keep normal `.webm`/`.mp4` extensions.
- Caption timing is word-accurate only with ElevenLabs; other providers estimate from script length.
- Beat detection, cutout, grade, reframe and stabilisation are deterministic canvas/CSS heuristics, not trained models. Do not describe them as AI vision.
- `next dev` rewrites only the managed AGENTS.md block; do not fight it.
- Keep `.taste-skill/` output and its gate reports out of product code unless you are doing a design pass.

## 9. Definition of done

- [ ] Build/typecheck passes with `npm run build`.
- [ ] Feature works with **no** API key (local path), and degrades cleanly with a bad key.
- [ ] Change is undoable and persists correctly (localStorage + IndexedDB).
- [ ] Privacy invariant holds: no media bytes sent to any server route (the two explicit browser-direct exceptions are AI Media and Music → From clip).
- [ ] Music library works with no keys: Openverse licensed tracks, TikTok discovery, and local extraction when AI detection is unavailable. No viral sound URL is ever proxied or imported.
- [ ] Keyboard accessible; shortcuts don't fire while typing; screen-reader announcement where relevant.
- [ ] `README.md` updated if user-visible behaviour changed; `AGENTS.md`/`DESIGN.md` updated if architecture/design changed.
- [ ] No secrets, generated build output, or large binaries added unintentionally.
