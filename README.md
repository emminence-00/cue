# Cue

An AI video editor that runs in your browser. Describe an editing style — "create a beluga (the youtuber discord style) edits" — and Cue decodes it into cuts, captions and a grade, then rebuilds your footage. Ask for a small edit or work the timeline by hand — both drive the same editing engine. Your media files stay on your machine: Cue's server never receives media bytes. The optional **AI Media** tools are the only exception — each one requires you to press a button that explicitly sends a selected still or the current frame straight from your browser to the provider you choose.

![Cue editor in dark mode](docs/editor-dark.png)

## Look and feel

Cue ships with **Mono Dark**: a near-black canvas, hairline separators, 2px controls and light monochrome type, in the spirit of a modern developer tool. The tool rail, media library, preview, properties and multi-track timeline sit in one flat frame — no floating cards, gradients or decorative colour — so the only thing that pops is your footage. Geist Mono carries the timecodes and the `[01]`-numbered navigation, and the high-contrast preference stays dark. The full visual system is documented in [`DESIGN.md`](DESIGN.md).

## What Cue can do

- **Edit locally, privately.** Import video, photo and audio files in the browser. Media bytes are decoded and rendered on your machine; the server never receives them.
- **Rebuild an editing style.** Describe a style in words, paste a social post link, or drop in a reference video. Cue decodes its cuts, pace, grade, captions and frame shape and reapplies them to your footage in one undoable step.
- **Ask for edits in plain language.** "Split at 2 seconds", "green screen clip 1", "add a dissolve between clips", "animate the title", "make clip 1 warmer", "cut the section out between 2 and 4", "add a photo of a mountain as b-roll", "mute", "undo", "export" — the assistant returns typed commands applied through the same editor engine as the toolbar.
- **Work a real multi-track timeline.** Trim, split, duplicate, reorder, merge, ripple/roll/slip edits, keyframes, markers, snapping, zoom, drag-to-reorder, and separate lanes for main video, overlays, text and audio.
- **Composite directly on the canvas.** Select, drag, resize and rotate elements; add text, stickers and captions; apply filters, effects, transitions, chroma-key cutouts, colour grades, auto-reframe and stabilisation.
- **Generate voice and find media.** Write a script and produce speech with ElevenLabs, OpenAI, Gemini or a browser voice, with editable timed captions. Search openly licensed stock video, photos, stickers and music from the Find panel.
- **Save and share edits.** Persist projects locally or save a portable `.cue` file containing the timeline and its media. Export a real MP4 (H.264/AAC) rendered in the browser.
- **Works without an API key.** The local planner, browser voice, canvas tools and export all function offline; AI providers are optional BYOK upgrades.

> Detailed behaviour, shortcuts, provider setup and current limits are listed below.

## What it does

Cue opens straight into the editor at `/`. `/editor` opens the **AI Editor** with the style-reference panel active; `/quick` opens the plain manual editor.

- **Workspace panels** — hide or reopen the library, properties panel and timeline from the header; on narrow screens use the Media / Timeline / Properties / Assistant tabs. Panel visibility and sizes are saved in this browser and restored on reload. **Editor settings → Workspace** has Standard / Compact / Focus presets.

- **Rebuild an editing style** — open the **AI** tool, paste an Instagram or TikTok post link (or a direct video URL), or drop in a reference video file. Cue samples the reference **locally in your browser** and decodes its cut rhythm, shot lengths, pace, transitions, colour grade, caption habit and frame shape into a `StyleProfile`. Preview the contact sheet and metrics, choose what to carry over, then hit **Rebuild on my footage** to apply that style to your own clips in one undoable step. The decoded profile survives switching tools, so you can decode first and import footage afterwards.
- **Ask for edits** — type things like “split at 2 seconds”, “shorten clip 3”, “cut the section out between 2 and 4”, “duplicate this clip”, “move clip 1 to the end”. The assistant also drives the finishing tools: “green screen clip 1”, “remove the background on this overlay”, “add a circle mask”, “add a whip pan transition into clip 2”, “apply glitch at 60%”, “add an opacity keyframe at 1.5”, “animate clip 1”, “freeze/reverse/loop this clip”, “add a speed ramp”, “make clip 1 warmer”, “add a vignette”, “steady this shot”, “reframe for vertical”, “set blend to screen”, “clean up the audio”, “add a marker at 3 called Drop”, “make clip 1 black and white”, “add text Hello at 1 for 2 seconds”, “mute”, “undo”, or “export”. The assistant returns typed commands that are applied to your timeline. Every reply shows a short **plan** so you can review the steps, and each change appears as a small card in the chat. Every command works offline through the local planner — a provider key only improves instruction following.
- **Ask for media** — the assistant also knows what is in your media bin and can search the free providers itself: “find aerial mountain footage and add it as b-roll”, “add a photo of a mountain as an overlay at 2s”, “put some music under this at 0.4 volume”. It picks an imported clip by name when one fits, otherwise chooses a stock result, downloads it through Cue's proxy into the browser, and places it — import, placement and any surrounding edits land as **one undoable change**. Stock results used in a reply appear as credit cards in the chat with source and license links. Your own media bytes still never leave the device.
- **Open the timeline** — the timeline is shown under the preview; use the timeline button in the preview controls or press `T` to hide/show it, and drag the handle above it to resize. It supports scrubbing, trim handles, in/out sliders, Split / Set in / Set out / Duplicate / Remove / Earlier / Later / Merge, drag-to-reorder, multi-select, and named tracks for main video, video overlays, text/captions, and audio. Open **Layers** (or press `L`) to add, rename, or remove video/text/audio tracks; drop media onto any lane. Zoom with the slider, `+`/`−`, `0` to fit, or by scrolling up/down over the timeline (the zoom anchors under the pointer); `Shift` + scroll pans horizontally, `Alt` + scroll moves between tracks, and `⌘/Ctrl` + scroll also zooms. A visible tool switcher provides Select, Blade, Hand, Zoom and Marker modes, and `Shift+F10` / the Menu key opens the same clip actions as a right-click. All timeline controls are keyboard accessible and announce changes to screen readers.
- **Direct manipulation** — click an element on the preview to select it, drag to move it (with centre/margin snapping guides), drag a corner to resize, or drag the ↻ handle to rotate. Double-click empty space to place text at that spot, double-click text to edit it inline, or drag a media tile from the library straight onto the frame to add an overlay where you drop it. Drag from the timeline to retime elements; use Properties → Align to frame / Layer order, or `⌘D` to duplicate.
- **Choose a clip** — the `TARGET` selector in the composer selects the clip that “this clip”, “it”, and “selected” refer to. Clicking a clip in the timeline selects it too.
- **Import** — drag and drop video, photo, or audio files anywhere in the window, or use the **Import media** button / file picker. Dropping files on the preview places them on the frame at the exact drop point (audio lands at the playhead); dropping elsewhere appends them to the timeline. A progress bar reports reading, decoding and placement.
- **Loading indicators** — a slim bar shows boot steps (checking the engine, restoring the project, preparing media), and the same indicator reports file import, speech generation and export progress.
- **AI voiceover** — open the **Voice** tool: let AI write a short script and titles from a brief, pick ElevenLabs, OpenAI, Gemini, or a free browser voice, choose a delivery style, and generate speech. The result becomes a real audio clip with editable, timed captions — place it at the playhead in A1, append it to the timeline, or keep it in the library.
- **Find assets** — open the **Find** tool in the editor's tool rail to search free videos, images, stickers, and music, then click a result to download it into your project. Attributions and licenses are shown on each result. No API key is required (see [Free media providers](#free-media-providers)).
- **Effects** — per-clip filters, speed, volume, fades, position, scale, rotation, opacity and crop; text/sticker/caption overlays with animation. The FX library also includes renderer-backed camera shake, lens flare, glitch, directional motion blur and an edge-based subject outline, plus Whip pan and Light leak transitions.
- **Cutout & background** — open **Cutout** to chroma-key a single colour (eyedropper or colour field), tune Strength / Shadow / spill cleanup / edge feather, sample the backdrop automatically from the current frame, paint eraser and restore strokes, and apply feathered Circle / Rect / Split / Film / Star masks. Everything runs locally on the canvas in preview and export.
- **AI Media (optional BYOK)** — open **AI Media** to use real models for background removal (remove.bg), 4× image upscaling (Stability AI), text-to-image generation and image outpainting (OpenAI Images). Keys are held only in that tab's memory; each operation clearly shows what is sent and needs an explicit click. Results become ordinary local clips in one undoable step. No key means these buttons stay disabled and every local tool keeps working.
- **Colour grade** — open **Colour** for three-way tonal wheels, exposure, contrast, saturation, temperature, tint, highlight/shadow lift, vignette and per-colour HSL. Grades are stored on the clip or overlay and are undoable like any other edit.
- **Auto reframe & stabilisation** — open **Reframe** to keep the busiest part of each frame in crop when switching to a vertical or square canvas (subject margin, crop strength, tracking smoothness), or to counter-shake a video clip using frame-to-frame motion matching (correction strength, extra crop, smoothing). Both are local canvas calculations shared by preview and export; choose the output shape from the panel or in Editor settings.
- **Beat sync, extraction & EditPilot** — audio properties can detect onsets and drop beat markers; any video clip's sound can be extracted onto its own audio lane. Noise reduction / normalise use a Web Audio filter chain in preview. The local **EditPilot** panel turns plain text such as “tighten cuts”, “freeze this frame”, “clean up the audio” or “add beat markers” into the same typed, undoable commands the toolbar uses.
- **Canvas sizes** — pick a frame from **Editor settings → Canvas**: video editing (HD 16:9, square, portrait, 4:3, ultrawide), YouTube (Full HD, 4K, Shorts), mobile/social (Instagram, TikTok, Snapchat, X), covers and thumbnails (YouTube thumbnail, album/podcast art, book cover, banners), or enter a **custom width × height** (64–7680px). The chosen size drives the preview, overlays and the exported MP4; cover-fit framing keeps media readable at any ratio.
- **Timeline templates (`.cue`)** — save the whole edit — cuts, text, effects, tracks and the original images/video/audio — as a portable `.cue` file, or store it in the **Templates → Timeline files** library. Opening a template restores the timeline with its media in place; select any image and use **Replace image** to swap it while keeping its timing and effects, or **Remove image** to delete it. Drop a `.cue` file anywhere on the editor to open it. Video exports keep standard `.webm` / `.mp4` extensions so they play everywhere.
- **Export** — renders the timeline in the browser and downloads a real MP4 file (H.264 video + AAC audio), named after the project. Empty renders are rejected rather than downloaded. You can also just ask the assistant to export.
- **Undo** — the undo button in the chat header reverses the last edit, whether it came from a command or the toolbar.

Keyboard shortcuts: `space` play/pause, `J`/`K`/`L` shuttle backwards/pause/forwards, `T` hide/show timeline, `S` split, `V` select, `B` blade, `H` hand, `Z` zoom, `M` marker, `←/→` step (hold `shift` for 0.1s), `Delete` remove clip, `?` open the shortcut/preferences dialog. With an element selected, `←/→/↑/↓` nudge it (`shift` for a fine nudge), `⌘/Ctrl+D` duplicates it, `Esc` deselects. When the timeline itself is focused, `+`/`−` zoom, `0` zooms to fit, and `L` opens Layers; focus a ruler to move the playhead with `←/→`, or focus a clip and press `Enter` to select it, `Alt+←/→` to nudge it, and `Shift+F10` for its action menu. Focus the resize grip above the timeline and use `↑`/`↓` to change its height (`shift` for larger steps, `Home`/`End` for the limits). Every shortcut can be remapped in **Editor settings → Shortcuts**. Typing in the chat or a field never triggers a shortcut.

## AI + local command mode

Cue works with no API key: a deterministic local planner parses the common editing phrases listed above. If a provider key is configured, a **LangGraph** state machine drafts the edit with the model, verifies every command against the current timeline, retries once on a bad response, and falls back to the local planner if needed. Both paths return the same typed command vocabulary, so the UI applies them through the same reducer as the toolbar.

The graph is asset-aware:

```
START → prepare ─┬─ discover → search ─┐
                 ├─ search ────────────┼→ generate → verify ─┬→ END
                 └─────────────────────┘        │             ├→ retry → generate
                                                └→ fallback ──┘
```

- `prepare` always builds a local plan and a media-bin inventory (name, kind, dimensions, usage count) from the timeline snapshot, so every path ends with a usable reply.
- A deterministic gate skips the stock branch for requests that clearly do not need new media (for example “split at 2 seconds”). When media is needed, `discover` asks the model for up to two concrete search phrases, then `search` queries the free providers on the server. Overly specific phrases fall back to shorter slices of the same request, and results are ranked by kind, title relevance and resolution.
- `generate` receives the inventory and ranked stock candidates (as `S1`, `S2`, … refs) alongside the timeline, and writes a `plan` plus typed commands. `verify` checks every command against the snapshot and the candidate list before anything reaches the browser.
- The browser resolves `useAsset` commands by downloading chosen results through `/api/assets/download`, decoding them into ordinary local clips, then dispatching the whole plan as a single `batch`. The server only sees search queries and metadata — never media bytes.

Supported providers (set one in `.env.local`, see `/settings`):

- `OPENROUTER_API_KEY`
- `OPENAI_API_KEY`
- `GEMINI_API_KEY` (or `GOOGLE_API_KEY`)
- `NVIDIA_API_KEY` or `NVIDIA_NIM_API_KEY` (NVIDIA NIM)

Set `AI_PROVIDER` to force one, and use the matching `*_MODEL` variable to change the model. NIM defaults to `nvidia/nemotron-3.5-lightning-30b-a3b`; older Llama 3.3 NIM IDs have reached end of life. The assistant's system prompt documents every editor feature and exactly how to use it; see `lib/assistant/prompt.ts`.

The **Voice** tool uses the same BYOK pattern for speech and script writing:

| Provider | Key / model variables | Notes |
| --- | --- | --- |
| [ElevenLabs](https://elevenlabs.io/app/settings/api-keys) | `ELEVENLABS_API_KEY`, optional `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL` | Studio voices; character alignment gives accurately timed captions. |
| OpenAI | reuses `OPENAI_API_KEY`; `OPENAI_TTS_MODEL` | Natural voices with a tone instruction. The older `tts-1` / `gpt-4o-mini-tts` models are deprecated and shut down on 2027-01-06. |
| Gemini TTS | reuses `GEMINI_API_KEY`; `GEMINI_TTS_MODEL` | Expressive voices and inline style metadata. |
| Browser voice | none | Uses installed device voices. Chrome/Edge record this tab's audio because the speech API has no direct capture stream. |

No provider key is required to use the editor: the local planner and browser voice still work. AI script/title writing needs one of the chat providers above.

The model only receives timeline **metadata** (clip names, positions, durations, playhead, selection, elements, audio lanes). Speech providers receive only the script and voice settings you submit. Media bytes never leave the browser, and generated speech is still an ordinary editable clip in the same undoable editor state. Speech keys can be saved in `/settings` (stored locally in `.cue/ai-config.json` and read only by the server) or supplied through `.env.local`; saved keys take precedence.

### Optional cloud media tools

The **AI Media** panel uses different keys on purpose: these calls go **browser → provider**, so Cue's server never sees the key or the image bytes. Keys are not persisted and disappear on reload.

| Provider | Key entered in | Sent when you click | Result |
| --- | --- | --- | --- |
| [remove.bg](https://www.remove.bg/api) | AI Media panel | The selected still, or the current preview frame for a video clip | Transparent PNG with a real subject matte, added as a new clip |
| [Stability AI](https://platform.stability.ai/account/keys) | AI Media panel | The selected still (reduced locally to ≤1 MP if needed) | 4× upscaled PNG |
| [OpenAI](https://platform.openai.com/api-keys) | AI Media panel | Text only for generation; padded image + mask + prompt for outpainting | New PNG still added to the timeline |

Every operation is an explicit, charged third-party request with its own progress and error state. There is no automatic upload and no key logging. Use the local **Cutout** tool for frame-by-frame control without leaving the browser; video cutout through remove.bg applies to the current frame only.

## Style prompts — describe it, get the edit

The primary input in the **AI Edit** tool (and in the Assistant chat) is a plain-language style request. Type something like **“create a beluga (the youtuber discord style) edits”**, press **Decode style**, and Cue:

1. Resolves the named style from a local catalog of editing grammars — Beluga/Discord storytime, Hype Short, Cinematic Vlog, True Crime Dossier and Lo-fi Loop. Aliases and cues such as “discord”, “screenshot”, “storytime” or “fast” score the match, and explicit modifiers (`9:16`, `no captions`, `black and white`, `slower`, `hard cuts`) override the recipe.
2. Shows the decoded readback before anything changes: matched phrases, shot rhythm, frame, caption format, grade and reaction style, with a confidence score.
3. Applies it as one `replaceCore` action — cut map, per-shot FX, Discord-style name-tag captions, reaction pops, accent punch-ins, frame and project name. Audio lanes stay untouched. One undo reverses the whole style rebuild.

The same decode happens when you type a style request into the **Assistant** chat; the reply lists exactly what it decoded and applied. With no API key the built-in catalog handles the work. With a provider configured, an unrecognised style (for example “a chaotic discord rat TikTok edit”) is sent to `/api/style/decode`, which returns the same validated recipe shape — no media, only the text you typed.

## AI Editor — decoding a reference style

The **AI Edit** tool also decodes an actual reference video: paste a link or drop a file. It has three stages:

1. **Resolve** — `POST /api/reference` accepts Instagram/TikTok post links or direct video URLs. It follows short links, reads public `og:`/oEmbed metadata, and returns a same-origin byte proxy URL for the media. The proxy (`/api/reference/media`) allowlists media hosts, validates every redirect target, blocks loopback/literal IPs and credentials, and forwards Range requests so the browser can seek.
2. **Decode** — `analyzeReferenceVideo` loads the video into a hidden `<video>` element and samples up to 72 frames onto a canvas. It measures frame-to-frame change to locate cuts, distinguishes fades/dissolves from hard cuts, derives pace and shot lengths, extracts a palette, estimates the grade, checks bottom-edge detail for captions, and builds a contact-sheet preview. Everything runs in the browser; no pixels are uploaded.
3. **Rebuild** — `buildRebuild` maps the decoded `StyleProfile` onto your current clips as a single `replaceCore` action: frame/aspect, shot-by-shot splits, per-segment filters, speed, zoom emphasis and fades, an optional caption per shot, and a project rename. Existing audio lanes are left untouched. Because it produces ordinary editor state, it is one undo away and stays editable with every existing tool.

With a provider key configured, `/api/reference/interpret` sends only the **numbers** (shots, pace, transitions, palette, metrics) to the model for a plain-language style name and tips. Without a key the local analysis still works — the AI read is a bonus, not a dependency.

Instagram and TikTok actively block scraping, so a post link often yields title/thumbnail metadata but no playable media. When that happens the panel tells you to drop the same video file locally; the decode path is identical and stays private. Four deterministic **Quick AI edits** (Tighten cuts, Caption it, Cinematic, Punch up) work on the current timeline without a reference.

## Timeline templates — saved `.cue` files

A template is a saved timeline, not just a style recipe. **Save timeline as .cue** in the editor header downloads a JSON-based `.cue` file containing the edit plus the original media bytes, so it opens with real images in place on any device. **Editor settings → Save as template** keeps the same file in the browser's template library.

Open one from **Templates → Timeline files → Open & edit**, use the header's **Open .cue** button, or drop the file onto the editor. The timeline comes back with undo available; select an image and **Replace image** swaps the picture while its cut length, position and effects stay put, or **Remove image** deletes it. Export normally to get a standard `.mp4` — the custom extension is only for the editable project file, never for the rendered video.

## Free media providers

The **Find** tool aggregates openly licensed media. Everything works with no key or account; add optional free keys to improve quality and unlock animated stickers.

| Provider | What it supplies | Key |
| --- | --- | --- |
| [Openverse](https://openverse.org/) | CC-licensed photos, transparent PNG stickers, and music/audio (sourced from Flickr, Jamendo, Freesound and others) | none |
| [Wikimedia Commons](https://commons.wikimedia.org/) | Freely licensed video and stills | none |
| [Pexels](https://www.pexels.com/api/) | HD stock footage and photos | `PEXELS_API_KEY` (free) |
| [Pixabay](https://pixabay.com/api/docs/) | Stock footage and photos | `PIXABAY_API_KEY` (free) |
| [Giphy](https://developers.giphy.com/) | Animated stickers and short MP4 loops | `GIPHY_API_KEY` (free) |

Set any of the keys in `.env.local` (see `.env.example`) and restart the dev server. The Find panel shows which sources are active, and each result displays its license, author, and a link to the original page.

- **Images** come from Openverse first, then Wikimedia Commons, Pexels, and Pixabay when configured.
- **Video** comes from Wikimedia Commons, with Pexels/Pixabay/Giphy added when configured. Commons is the only no-key source with real footage.
- **Stickers** use transparent PNGs from Openverse; a Giphy key adds animated stickers.
- **Music** uses Openverse audio (CC-licensed tracks and sound effects). You can preview a track before adding it; it lands on an audio lane.

Downloads go through `/api/assets/download`, which only proxies HTTPS URLs returned by the search route (or known media CDNs). Files are decoded locally — nothing you import is uploaded. Check each result's license before publishing.

## Run it

```bash
npm install
npm run dev
```

Open `http://localhost:3200` and drop a few files onto the window. No API key or account is needed.

`npm run dev` and `npm run build` opt into webpack (`--webpack`) because the older FFmpeg helper module still contains a runtime worker URL that Turbopack cannot resolve. Webpack keeps the project buildable; the MP4 export itself uses its own local worker.

## Current limits

- Export renders in **real time** — an 8-second edit takes about 8 seconds. Keep the tab open while it runs.
- Export produces **MP4** (H.264/AAC) in recent Chrome or Edge browsers. The first export loads the local FFmpeg core (about 31 MB), so keep the tab open until it finishes.
- Audio is mixed from source video/audio clips; generated placeholder visuals are shown for audio-only clips.
- The assistant can drive every local editing feature — trim/split/remove a range/move/merge, chroma-key and shape cutouts, filters, manual grades, stackable effects, transitions, keyframes and preset animations, freeze/reverse/loop/speed ramps, reframe, stabilisation, blend modes, audio cleanup, markers, text/sticker overlays, multi-track audio, frame presets, undo/redo and export — plus free stock media from the Find providers. It cannot generate new pixels or run a trained vision/segmentation model: cutout, grade, reframe and stabilisation are deterministic canvas heuristics. Use the **AI Media** panel for model-backed still cutouts, upscaling, generation and outpainting; it cannot invent video footage or render formats other than MP4. Imported stock must be playable by the browser; rare codecs listed by a provider may not decode. Generated speech and scripts come from the **Voice** tool, and musical beat detection from **EditPilot**, not from the chat command vocabulary.
- Style decoding analyses at most the first 45 seconds of a reference at ~4 samples/second. It infers a *visual* editing style (cuts, pace, grade, captions, frame) — it does not detect audio beats, recognise faces/objects, or generate new footage. Rebuild maps the style onto the clips you already have; social platforms frequently block link playback, so the local-file fallback is the reliable path.
- The local cutout, grade, reframe, stabilisation and named FX are deterministic canvas/CSS effects, not trained models. **Auto cutout** samples the frame's corners, so it works best on a plain backdrop; **Outline** is an edge heuristic rather than body tracking; **Auto reframe** follows image contrast rather than a detected person or object; **Stabilisation** cancels translation only (no rotation, perspective or rolling-shutter correction); beat markers come from local waveform peaks. The optional **AI Media** tools add real model-backed still cutout, 4× image upscaling, generation and outpainting, but only when you supply a key and explicitly trigger the request. Video cutout there is frame-only. True video mattes/segmentation, optical-flow frame interpolation, avatars/talking heads, eye-contact correction, AI retouch, full voice changing, lyrics and gyro-style stabilisation remain unimplemented. Speed ramps use integrated Montage / Hero / Bullet curves without optical-flow frame interpolation.
- Browser voice quality and available voices depend on the operating system. It requires sharing this tab's audio and produces a WebM recording; server providers return MP3/WAV directly.
- Caption timing is word-accurate with ElevenLabs. Other providers estimate timing from script length, so it can drift slightly from the spoken audio.

## Project structure (for contributors)

The edit is a single typed state machine; the chat UI and the manual toolbar both dispatch into it.

- `lib/quick.ts` — media types, timeline math, canvas drawing, MIME helpers.
- `lib/voice/` — speech provider adapters, caption timing, browser capture, and provider catalogue.
- `app/api/voice/route.ts` — server-side BYOK speech generation and ElevenLabs voice listing.
- `lib/assets.ts` — asset types, provider metadata, MIME helpers shared by UI and API.
- `lib/assets/providers.ts` — free-provider adapters (Openverse, Commons, Pexels, Pixabay, Giphy) and result aggregation.
- `lib/assets/registry.ts` — short-lived URL allowlist protecting the download proxy.
- `lib/editor/types.ts` — `EditorCore`, `EditorAction`, and undoable `EditorState`.
- `lib/editor/reducer.ts` — pure reducer: every edit is an `EditorAction`, with undo/redo history.
- `lib/editor/cutout.ts` — chroma key, spill suppression, eraser/restore strokes and feathered shape masks.
- `lib/editor/color.ts` — three-way colour wheels, tonal controls, HSL and vignette pixel pass.
- `lib/editor/frameTools.ts` — contrast-based subject tracking, block-match shake estimation and crop resolution.
- `lib/editor/fxCanvas.ts` — renderer-backed glitch, outline, lens flare, motion blur and camera-shake math.
- `lib/editor/audioTools.ts`, `lib/editor/audioGraph.ts` — local beat detection and the preview Web Audio filter/normalisation chain.
- `lib/editor/geometry.ts` — shared element bounds/hit testing for canvas rendering and interaction.
- `lib/editor/storage.ts` — browser persistence: project state in localStorage, media and `.cue` templates in IndexedDB.
- `lib/editor/projectFile.ts` — `.cue` project format: pack/unpack the timeline and its media bytes into a portable template file.
- `components/editor/CanvasStage.tsx` — preview interaction layer: select, drag, resize, rotate, inline text, drop-to-place.
- `lib/assistant/types.ts` — the `AssistantCommand` vocabulary (including `useAsset`), stock candidate/attribution types, and chat/message types.
- `lib/assistant/commands.ts` — maps non-asset assistant commands to editor actions (with bounds checks).
- `lib/assistant/assets.ts` — shared, DOM-free helpers: media intent detection, bin inventory, query simplification, candidate ranking, command validation.
- `lib/assistant/media.ts` — browser-only plumbing: downloads stock via the proxy, decodes it into local `QClip`s, and resolves an entire reply into one editor batch.
- `lib/assistant/local.ts` — offline planner used when no model is configured (understands stock requests too).
- `lib/assistant/prompt.ts` — system prompts (including asset-intent selection), timeline snapshot + bin inventory builder, response validation.
- `lib/assistant/snapshot.ts` — converts the browser snapshot back to editor state for command verification.
- `lib/assistant/graph.ts` — LangGraph state machine: prepare → [discover → search] → generate → verify → retry/fallback → END.
- `lib/ai.ts` — BYOK provider adapters (OpenRouter, OpenAI, Gemini, NVIDIA NIM).
- `lib/ai-config.ts` — server-only saved provider and speech keys (`.cue/ai-config.json`).
- `lib/cloudMedia.ts` — client-only BYOK media adapters (remove.bg, Stability AI, OpenAI Images); keys and image bytes never enter a Cue route.
- `components/editor/AIMediaPanel.tsx` — AI Media tool UI with in-memory keys, disclosure and operation status.
- `app/api/assistant/route.ts` — chat endpoint: runs the LangGraph graph.
- `lib/style/types.ts` — the language-to-edit `StyleRecipe` and `DecodedStyle` shapes.
- `lib/style/catalog.ts` — built-in named styles and their aliases, cues and editing numbers.
- `lib/style/decode.ts` — scores a typed request against the catalog and applies explicit modifiers.
- `lib/style/apply.ts` — turns a recipe into ordinary editor state in one undoable rebuild.
- `lib/style/validate.ts` — bounds-checks model-written recipes and formats the decoded readout.
- `app/api/style/decode/route.ts` — optional BYOK decoding for styles outside the catalog.
- `lib/reference/link.ts` — IG/TikTok/direct URL classification, redirect validation and metadata scraping.
- `app/api/reference/route.ts` — resolves a reference link into metadata plus a same-origin media proxy URL.
- `app/api/reference/media/route.ts` — allowlisted, Range-aware byte proxy for canvas-safe media.
- `lib/reference/analyze.ts` — browser-side frame sampling: cuts, pace, transitions, palette, grade, contact sheet.
- `lib/reference/rebuild.ts` — maps a `StyleProfile` onto `EditorCore` as one undoable edit.
- `lib/reference/studio.ts` — `useReferenceStudio` hook owning decode state outside the panel.
- `components/ReferencePanel.tsx` — AI Editor panel: link/file input, style preview, rebuild options, quick edits.
- `app/api/reference/interpret/route.ts` — optional model-written style name and tips from profile numbers.
- `components/VideoEditor.tsx` — orchestrator: playback, preview canvas, import, export, chat state.
- `components/ChatPanel.tsx` — chat UI, suggestions, clip chooser, action cards.
- `components/EditorTimeline.tsx` — timeline UI, trim handles, and editing toolbar.

To add a new AI-editable operation: add an action to `EditorAction` and handle it in `lib/editor/reducer.ts`, add a command type and resolver case in `lib/assistant/`, add it to the prompt and local planner, then expose a button in `EditorTimeline` or a phrase in `ChatPanel`. Because both surfaces use the same reducer, the change works from chat and from the toolbar automatically.

## Stack

Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Lucide icons, LangGraph for assistant orchestration. Rendering uses canvas `captureStream()`, WebAudio, and `MediaRecorder`.
