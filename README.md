# Cue

An AI video editor that runs in your browser. Describe an editing style — "create a beluga (the youtuber discord style) edits" — and Cue decodes it into cuts, captions and a grade, then rebuilds your footage. Ask for a small edit or work the timeline by hand — both drive the same editing engine. Your media files stay on your machine: Cue's server never receives media bytes. The optional **AI Media** tools are the only exception — each one requires you to press a button that explicitly sends a selected still or the current frame straight from your browser to the provider you choose.

**[Watch the 30-second cut](promo/jjk-edit-web.mp4)** — a *Jujutsu Kaisen*-styled promo built to show the editor doing real work. Every feature beat cuts to a real screen from a live session — the multitrack timeline, the assistant planning an edit, style decode, Brief → cut, music, voiceover, captions and a real MP4 export — framed by character cards and black-flash impact frames. Character art is public promotional render art, not episode footage; all motion graphics are original. ([1080p master](promo/jjk-edit.mp4) · built with [`promo/jjk.py`](promo/jjk.py))

![The Cue editor: tool rail, media library, preview, properties and a multi-track timeline](docs/editor.jpg)

## Look and feel

Cue ships with **Mono Dark**: a near-black canvas, hairline separators, 2px controls and light monochrome type, in the spirit of a modern developer tool. The tool rail, media library, preview, properties and multi-track timeline sit in one flat frame — no floating cards, gradients or decorative colour — so the only thing that pops is your footage. Geist Mono carries the timecodes and the `[01]`-numbered navigation, and the high-contrast preference stays dark. The full visual system is documented in [`DESIGN.md`](DESIGN.md).

| | |
| --- | --- |
| ![Landing page](docs/landing.png) | ![Timeline](docs/timeline.png) |
| ![Assistant](docs/assistant.png) | ![Style & reference](docs/style.png) |
| ![Brief → cut](docs/brief.png) | ![Music library](docs/music.png) |
| ![Voice studio](docs/voice.png) | |

## What Cue can do

- **Edit locally, privately.** Import video, photo and audio files in the browser. Media bytes are decoded and rendered on your machine; the server never receives them.
- **Brief → cut.** Pick **Brief** in the editor navbar, type a topic and a target runtime (or paste a full narration script in **From a script** — each scene becomes beats, your own sentences become the captions, and the closing on-screen quote becomes the final card, with no AI planning at all), and Cue plans the beats, pulls freely licensed media for each one (stills when no footage exists — free libraries carry almost no footage of named people), adds slow motion, captions and an optional music bed, and lays the whole cut on the timeline as one undoable step. It never generates or films new footage, and captions only state what the planner is confident about.
- **Rebuild an editing style, or replay a reference exactly.** Describe a style in words, paste a social post link, or drop in a reference video. Cue decodes its cuts, beats, transitions, overlays, grade and frame shape — then either reapplies the look to your footage or replays the original file with its full edit structure as editable, undoable timeline state.
- **Ask for edits in plain language.** "Split at 2 seconds", "green screen clip 1", "add a dissolve between clips", "animate the title", "make clip 1 warmer", "cut the section out between 2 and 4", "add a photo of a mountain as b-roll", "mute", "undo", "export" — the assistant returns typed commands applied through the same editor engine as the toolbar.
- **Work a real multi-track timeline.** Trim, split, duplicate, reorder, merge, ripple/roll/slip edits, keyframes, markers, snapping, zoom, drag-to-reorder, and separate lanes for main video, overlays, text and audio.
- **Animated numbers (counters).** Any text or caption can count — “count from 1 to 10 over 5 seconds with a pop”, “$0 to 1,000,000 raised”, “count to 100 percent”. The digits are real keyframes, so the count is editable on the timeline, one undo step, and identical in preview and export. Add a prefix ($), suffix (%), decimals, thousands separators, and a per-step flourish (pop, slam, glow). Build it in Properties → **Counter** on a selected text element, or ask the assistant.
- **Composite directly on the canvas.** Select, drag, resize and rotate elements; add text, stickers and captions; apply filters, effects, transitions, chroma-key cutouts, colour grades, auto-reframe and stabilisation.
- **Generate voice and find media.** Write a script and produce speech with ElevenLabs, OpenAI, Gemini or a browser voice, with editable timed captions. Search openly licensed stock video, photos, stickers and music from the Find panel.
- **Pull clips from YouTube and TikTok.** Paste a post link in the Assistant panel's **Clips** mode (or ask the assistant "import this tiktok <link>") and Cue resolves the link, downloads the file through its allowlisted proxy and decodes it into ordinary local media on your timeline. It then samples a still every 10 seconds, finds the post's own hard cuts, and, with a Gemini key you paste in that same panel, reads each still with a vision model. The result is a shot sheet stored on the clip and shot markers on the timeline, so the editing assistant knows what the footage shows and where the original editor cut before it touches your cut. One import is one undoable step.
- **Browse trending music.** With a Spotify app key the Trending feed is Spotify: real durations, popularity shown as PEAK, the official Search API when you type, and **Add to A1** which extracts the track as a tagged mp3 and lands it on the timeline as one undoable step. Without keys it stays the creator-safe Jamendo/Openverse feed. The viral-sounds discovery feed (TikTok/YouTube) stays discovery-only, and the "From clip" tab identifies music with AI or falls back to extracting the clip's audio locally.
- **Sound effects that fit the moment.** The Music tool's Effects shelf searches 7,863 CC0 / public-domain sounds (whooshes, risers, impacts, pops, clicks, bass drops, vinyl scratches, coin pickups, foley, ambience) by name and category, with no key and no credit needed. The assistant knows what each sound is, so "add a whoosh on the cut", "put a riser before the drop" or "applause at the end" place the right effect at the right time. Place one at the playhead or one per cut boundary in a single undoable step.
- **Save and share edits.** Persist projects locally or save a portable `.cue` file containing the timeline and its media. Export a real MP4 (H.264/AAC) rendered in the browser.
- **Works without an API key.** The local planner, browser voice, canvas tools and export all function offline; AI providers are optional BYOK upgrades.

> Detailed behaviour, shortcuts, provider setup and current limits are listed below.

## What it does

The landing page at `/` introduces Cue and links into the editor. `/editor` opens the **AI Editor** with the style-reference panel active; `/quick` opens the plain manual editor.

- **Workspace panels** — hide or reopen the library, properties panel and timeline from the header; on narrow screens use the Media / Timeline / Properties / Assistant tabs. On phones the Media tab carries a labelled, scrollable row of the same navbar items (Media, Audio, **Music**, Text, Stickers, **Effects**, Transitions, Filters, Cutout, … plus Assistant, Edits, Clips, Style and Brief) so every surface is reachable on a phone, and Undo / Redo and **Editor settings** stay visible — the latter links straight to **AI provider, API keys & model** for adding a key. Panel visibility and sizes are saved in this browser and restored on reload. **Editor settings → Workspace** has Standard / Compact / Focus presets.

- **Rebuild an editing style** — describe the style in the chat under **Assistant**, or pick **Style** in the editor navbar to paste an Instagram or TikTok post link (or a direct video URL) or drop in a reference video file. Cue samples the reference **locally in your browser** and decodes its cut rhythm, shot lengths, pace, transitions, colour grade, caption habit and frame shape into a `StyleProfile`. Preview the contact sheet and metrics, choose what to carry over, then hit **Rebuild on my footage** to apply that style to your own clips in one undoable step. A local file also unlocks **Replay reference exactly**: Cue imports the file as a real clip and rebuilds every decoded shot, beat, transition, overlay slot and per-shot grade/effect in one undo step. Decoded effects and transitions are recorded as inactive objects so the reference frames stay untouched; enable any of them in Properties to keep editing. The decoded profile survives switching tools and layout changes, so you can decode first and import footage afterwards. Drag the seam above the tool block (or focus it and use the arrow keys) to zoom that half of the panel in and out; the Edits / Style / Brief strip switches which surface the block shows.
- **Ask for edits** — type things like “split at 2 seconds”, “shorten clip 3”, “cut the section out between 2 and 4”, “duplicate this clip”, “move clip 1 to the end”. The assistant also drives the finishing tools: “green screen clip 1”, “remove the background on this overlay”, “add a circle mask”, “add a whip pan transition into clip 2”, “apply glitch at 60%”, “add an opacity keyframe at 1.5”, “animate clip 1”, “count from 1 to 10 with a pop”, “freeze/reverse/loop this clip”, “add a speed ramp”, “make clip 1 warmer”, “add a vignette”, “steady this shot”, “reframe for vertical”, “set blend to screen”, “clean up the audio”, “add a marker at 3 called Drop”, “make clip 1 black and white”, “add text Hello at 1 for 2 seconds”, “mute”, “undo”, or “export”. The assistant returns typed commands that are applied to your timeline. Every reply shows a short **plan** so you can review the steps, and each change appears as a small card in the chat. Every command works offline through the local planner — a provider key only improves instruction following.
- **Ask for media** — the assistant also knows what is in your media bin and can search the free providers itself: “find aerial mountain footage and add it as b-roll”, “add a photo of a mountain as an overlay at 2s”, “put some music under this at 0.4 volume”. It picks an imported clip by name when one fits, otherwise chooses a stock result, downloads it through Cue's proxy into the browser, and places it — import, placement and any surrounding edits land as **one undoable change**. Stock results used in a reply appear as credit cards in the chat with source and license links. Your own media bytes still never leave the device.
- **Open the timeline** — the timeline is shown under the preview; use the timeline button in the preview controls or press `T` to hide/show it, and drag the handle above it to resize. It supports scrubbing, trim handles, in/out sliders, Split / Set in / Set out / Duplicate / Remove / Earlier / Later / Merge, drag-to-reorder, multi-select, and named tracks for main video, video overlays, text/captions, and audio. Every clip, overlay and audio layer carries its own ✕ that removes just that layer; `Shift`/`⌘`-click adds a layer to the current selection, so several layers or lanes can be removed together. Open **Layers** (or press `L`) to add, rename, or remove video/text/audio tracks; drop media onto any lane. Every lane except the main video lane can be removed with the ✕ in its header — its clips and overlays move to another lane of the same kind, or are deleted when there is none (one undo brings the whole lane back). The eye icon hides a lane everywhere — canvas, audio and export — and the padlock locks it against dragging, nudging and deleting. Zoom is relative to the length of the edit: 1× is the level at which the whole project spans the timeline panel, so a 5-second cut and a 5-minute one each get a scale that suits them instead of sharing one fixed pixel rate. The footer shows how much of the project is on screen (for example `152.0s of 297.9s`). Zoom with the slider, `+`/`−`, `0` to fit, or by scrolling up/down over the timeline (the zoom anchors under the pointer); `Shift` + scroll pans horizontally, `Alt` + scroll moves between tracks, and `⌘/Ctrl` + scroll also zooms. Zooming out stops at 0.2× past fit, so one long clip dropped onto a short project can still be shrunk to a glanceable size. A single clip dropped on a lane lands as a 5-second block instead of the whole source — drag its right trim handle to lengthen it. A visible tool switcher provides Select, Blade, Hand, Zoom and Marker modes, and `Shift+F10` / the Menu key opens the same clip actions as a right-click. All timeline controls are keyboard accessible and announce changes to screen readers.
- **Direct manipulation** — click an element on the preview to select it, drag to move it (with centre/margin snapping guides), drag a corner to resize, or drag the ↻ handle to rotate. Double-click empty space to place text at that spot, double-click text to edit it inline, or drag a media tile from the library straight onto the frame to add an overlay where you drop it. Drag from the timeline to retime elements; use Properties → Align to frame / Layer order, or `⌘D` to duplicate.
- **Choose a clip** — the `TARGET` selector in the composer selects the clip that “this clip”, “it”, and “selected” refer to. Clicking a clip in the timeline selects it too.
- **Import** — drag and drop video, photo, or audio files anywhere in the window, or use the **Import media** button / file picker. Dropping files on the preview places them on the frame at the exact drop point (audio lands at the playhead); dropping on a timeline lane imports them and places them on that lane (V1 gets sequence clips, V2/T1 overlays, an A lane an audio layer); dropping elsewhere appends them to the timeline. A progress bar reports reading, decoding and placement.
- **Loading indicators** — a slim bar shows boot steps (checking the engine, restoring the project, preparing media), and the same indicator reports file import, speech generation and export progress.
- **AI voiceover** — open the **Voice** tool: let AI write a short script and titles from a brief, pick ElevenLabs, OpenAI, Gemini, or a free browser voice, choose a delivery style, and generate speech. The result becomes a real audio clip with editable, timed captions — place it at the playhead in A1, append it to the timeline, or keep it in the library.
- **Find assets** — open the **Find** tool in the editor's tool rail to search free videos, images, stickers, and music, then click a result to download it into your project. Attributions and licenses are shown on each result. No API key is required (see [Free media providers](#free-media-providers)).
- **Effects** — per-clip filters, speed, volume, fades, position, scale, rotation, opacity and crop; text/sticker/caption overlays with animation. The FX library also includes renderer-backed camera shake, lens flare, glitch, directional motion blur and an edge-based subject outline, plus Whip pan and Light leak transitions.
- **Keyframes & counters** — every clip, overlay and audio layer carries animation keyframes for position, scale, rotation, opacity, volume, brightness, contrast, saturation, blur, effect intensity and a counter, with linear/ease/bezier/hold interpolation. The Counter section on a text element builds an animated number (1 → 10, $0 → 1,000,000, 0 → 100%) as one undoable batch, with a pop, slam or glow on every step.
- **Cutout & background** — open **Cutout** to chroma-key a single colour (eyedropper or colour field), tune Strength / Shadow / spill cleanup / edge feather, sample the backdrop automatically from the current frame, paint eraser and restore strokes, and apply feathered Circle / Rect / Split / Film / Star masks. Everything runs locally on the canvas in preview and export.
- **AI Media (optional BYOK)** — open **AI Media** to use real models for background removal (remove.bg), 4× image upscaling (Stability AI), text-to-image generation and image outpainting (OpenAI Images), and **Describe clip** (Gemini) — the last one answers "what is in this media?", storing one plain sentence on the clip so the assistant can use it as context. Keys are held only in that tab's memory; each operation clearly shows what is sent and needs an explicit click. Results become ordinary local clips (or clip metadata) in one undoable step. No key means these buttons stay disabled and every local tool keeps working.
- **Colour grade** — open **Colour** for three-way tonal wheels, exposure, contrast, saturation, temperature, tint, highlight/shadow lift, vignette and per-colour HSL. Grades are stored on the clip or overlay and are undoable like any other edit.
- **Auto reframe & stabilisation** — open **Reframe** to keep the busiest part of each frame in crop when switching to a vertical or square canvas (subject margin, crop strength, tracking smoothness), or to counter-shake a video clip using frame-to-frame motion matching (correction strength, extra crop, smoothing). Both are local canvas calculations shared by preview and export; choose the output shape from the panel or in Editor settings.
- **Beat sync & extraction** — audio properties can detect onsets and drop beat markers; any video clip's sound can be extracted onto its own audio lane. Noise reduction / normalise use a Web Audio filter chain in preview. Plain text such as “tighten cuts”, “freeze this frame”, “clean up the audio” or “add beat markers” goes through the **Assistant** panel, which turns it into the same typed, undoable commands the toolbar uses.
- **Canvas sizes** — pick a frame from **Editor settings → Canvas**: video editing (HD 16:9, square, portrait, 4:3, ultrawide), YouTube (Full HD, 4K, Shorts), mobile/social (Instagram, TikTok, Snapchat, X), covers and thumbnails (YouTube thumbnail, album/podcast art, book cover, banners), or enter a **custom width × height** (64–7680px). The chosen size drives the preview, overlays and the exported MP4; cover-fit framing keeps media readable at any ratio.
- **Timeline templates (`.cue`)** — save the whole edit — cuts, text, effects, tracks and the original images/video/audio — as a portable `.cue` file, or store it in the **Templates → Timeline files** library. Opening a template restores the timeline with its media in place; select any image and use **Replace image** to swap it while keeping its timing and effects, or **Remove image** to delete it. Drop a `.cue` file anywhere on the editor to open it. Video exports keep standard `.webm` / `.mp4` extensions so they play everywhere.
- **Export** — renders the timeline in the browser and downloads a real MP4 file (H.264 video + AAC audio), named after the project. Empty renders are rejected rather than downloaded. You can also just ask the assistant to export.
- **Undo** — the undo button in the chat header reverses the last edit, whether it came from a command or the toolbar.

Keyboard shortcuts: `space` play/pause, `J`/`K`/`L` shuttle backwards/pause/forwards, `T` hide/show timeline, `S` split, `V` select, `B` blade, `H` hand, `Z` zoom, `M` marker, `←/→` step (hold `shift` for 0.1s), `Delete` (or `⌫` on Apple keyboards) remove clip, `?` open the shortcut/preferences dialog. With an element selected, `←/→/↑/↓` nudge it (`shift` for a fine nudge), `⌘/Ctrl+D` duplicates it, `Esc` deselects. When the timeline itself is focused, `+`/`−` zoom, `0` zooms to fit, and `L` opens Layers; focus a ruler to move the playhead with `←/→`, or focus a clip and press `Enter` to select it, `Alt+←/→` to nudge it, and `Shift+F10` for its action menu. Focus the resize grip above the timeline and use `↑`/`↓` to change its height (`shift` for larger steps, `Home`/`End` for the limits). Every shortcut can be remapped in **Editor settings → Shortcuts**. Typing in the chat or a field never triggers a shortcut.

## AI + local command mode

Cue works with no API key: a deterministic local planner parses the common editing phrases listed above. If a provider key is configured, a **LangGraph** state machine drafts the edit with the model, verifies every command against the current timeline, retries once on a bad response, and falls back to the local planner if needed. Both paths return the same typed command vocabulary, so the UI applies them through the same reducer as the toolbar.

Every reply applies an edit when one is possible. If the model answers with only a clarifying question while the local planner can already do the edit, the local plan is used instead, so the agent edits rather than interrogating. Each model call is capped by `AI_TIMEOUT_MS` (default 40s); a slow or failing provider therefore ends with the local planner applying the edit rather than a spinner that never finishes. The chat header shows which engine answered, and offers **Settings →** to add a key whenever none is configured.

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
- `importClip` is the link-import command: the server only checks its shape (a YouTube/TikTok URL), the browser resolves, proxies, decodes, samples stills every 10s, maps the post's cuts and, with a vision key, describes them, landing clip + shot markers as one undoable step. It skips the stock branch, because no provider search is involved.
- The browser resolves `useAsset` commands by downloading chosen results through `/api/assets/download`, decoding them into ordinary local clips, then dispatching the whole plan as a single `batch`. The server only sees search queries and metadata — never media bytes.

Supported providers (set one in `.env.local`, see `/settings`):

- `OPENROUTER_API_KEY`
- `OPENAI_API_KEY`
- `GEMINI_API_KEY` (or `GOOGLE_API_KEY`)
- `NVIDIA_NIM_API_KEY` (NVIDIA NIM)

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
| [Google Gemini](https://aistudio.google.com/apikey) | AI Media panel | The selected still, or the current preview frame for a video clip, plus the clip's name | One plain sentence describing the frame, stored on the clip as metadata |

Every operation is an explicit, charged third-party request with its own progress and error state. There is no automatic upload and no key logging. Use the local **Cutout** tool for frame-by-frame control without leaving the browser; video cutout through remove.bg applies to the current frame only.

**Describe clip** (Gemini) is how the assistant learns what your media shows: the reply is stored on the clip and travels with the project file and your browser storage — never to a Cue route. Described clips appear in the media inventory the planner reads, so "cut to the harbour shot" can find the right clip instead of guessing from the filename.

## Style prompts — describe it, get the edit

The primary input in the **Assistant** panel is the chat composer. Type something like **“create a beluga (the youtuber discord style) edits”**, press Enter, and Cue:

1. Resolves the named style from a local catalog of editing grammars — Beluga/Discord storytime, Hype Short, Cinematic Vlog, True Crime Dossier and Lo-fi Loop. Aliases and cues such as “discord”, “screenshot”, “storytime” or “fast” score the match, and explicit modifiers (`9:16`, `no captions`, `black and white`, `slower`, `hard cuts`) override the recipe.
2. Shows the decoded readback before anything changes: matched phrases, shot rhythm, frame, caption format, grade and reaction style, with a confidence score.
3. Applies it as one `replaceCore` action — cut map, per-shot FX, Discord-style name-tag captions, reaction pops, accent punch-ins, frame and project name. Audio lanes stay untouched. One undo reverses the whole style rebuild.

The same decode happens when you type a style request into the **Assistant** chat; the reply lists exactly what it decoded and applied. With no API key the built-in catalog handles the work. With a provider configured, an unrecognised style (for example “a chaotic discord rat TikTok edit”) is sent to `/api/style/decode`, which returns the same validated recipe shape — no media, only the text you typed.

## AI Editor — decoding a reference style

The Style surface also decodes an actual reference video: paste a link or drop a file. It has three stages:

1. **Resolve** — `POST /api/reference` accepts Instagram/TikTok post links or direct video URLs. It follows short links, reads public `og:`/oEmbed metadata, and returns a same-origin byte proxy URL for the media. The proxy (`/api/reference/media`) allowlists media hosts, validates every redirect target, blocks loopback/literal IPs and credentials, and forwards Range requests so the browser can seek.
2. **Decode** — `analyzeReferenceVideo` loads the video into a hidden `<video>` element and samples up to 72 frames onto a canvas. It measures frame-to-frame change to locate cuts, distinguishes fades/dissolves from hard cuts, derives pace and shot lengths, extracts a palette, estimates the grade, checks bottom-edge detail for captions, and builds a contact-sheet preview. Everything runs in the browser; no pixels are uploaded.
3. **Rebuild** — `buildRebuild` maps the decoded `StyleProfile` onto your current clips as a single `replaceCore` action: frame/aspect, shot-by-shot splits, per-segment filters, speed, zoom emphasis and fades, an optional caption per shot, and a project rename. Existing audio lanes are left untouched. Because it produces ordinary editor state, it is one undo away and stays editable with every existing tool.

### Exact replay (local files)

Dropping a file runs `analyzeReplay` in the same local pass: `StyleProfile` for the existing readback plus a serialisable `ReplayRecipe`. Audio is decoded with WebAudio and searched for a 60–200 BPM grid with spectral flux and autocorrelation; if audio cannot be decoded, cut timing supplies a visual fallback. Frame signals estimate grain, vignette, chromatic separation, scanlines, blur and persistent overlay regions. **Replay reference exactly** imports the original file with `prepareMediaFile` and calls `buildReplayCore`, producing one `replaceCore` payload:

- a segment per decoded shot, all pointing at the reference clip, plus a shot marker;
- up to 400 beat markers (downbeats called out separately);
- a real `Transition` for every decoded non-cut boundary, with its type and duration but `enabled: false`;
- each shot's decoded grade and effects attached as disabled `ClipEffect`s (with confidence and notes in `params`), so toggling one in Properties makes it active;
- editable overlay slots at detected regions, hidden at `opacity: 0` because the original art is baked into the frames;
- the reference's own audio, which plays through the main video element in preview and export — no duplicate audio layer.

Preview frames are the original frames. The MP4 export still re-encodes through the browser's canvas/`MediaRecorder` pipeline, so "pixel-identical" describes the source frames, not the final compressed file. `Re-apply decoded look` is an explicit opt-in for reusing the recipe on the reference; it doubles the look and is off by default.

With a provider key configured, `/api/reference/interpret` sends only the **numbers** (shots, pace, transitions, palette, metrics) to the model for a plain-language style name and tips. Without a key the local analysis still works — the AI read is a bonus, not a dependency.

Instagram and TikTok actively block scraping, so a post link often yields title/thumbnail metadata but no playable media. When that happens the panel tells you to drop the same video file locally; the decode path is identical and stays private. The **Assistant** panel's tool block switches modes with an **Edits / Style / Brief** strip. **Edits** holds four deterministic one-tap passes (Tighten cuts, Caption it, Cinematic, Punch up) that work on the current timeline without a reference.

## Clips from links (YouTube & TikTok)

The **Clips** mode of the Assistant panel turns a post link into editable local media. Paste a YouTube (watch, shorts, youtu.be) or TikTok video URL, press import, and:

1. **Resolve** — `POST /api/clips/resolve` reads public metadata for the post and returns a same-origin media URL: TikTok through its public JSON endpoint, YouTube through public Invidious API instances (progressive MP4 streams). Every redirect hop is registered in the short-lived asset allowlist, so the file downloads through the same `/api/assets/download` proxy every other asset uses. No bytes are stored server-side.
2. **Decode** — the browser downloads the file, decodes it with the same local path as a dropped file, and places it on the main sequence — at the playhead or appended — as one undoable step.
3. **Sample**. A still is captured every 10 seconds (plus the opening frame, up to 12 stills) onto a canvas in your browser. Frames never leave the page on their own.
4. **Transition map** — the imported clip's own hard cuts are detected with the same local frame-pass the `splitScenes` command uses, so you know where the original editor cut, not a guess from the title.
5. **Read**. With a Gemini key entered in the panel (held in that tab's memory, sent browser-direct exactly like **AI Media → Describe clip**), each still becomes one plain sentence about what it shows. Without a key the import still works: the shot sheet keeps the timing and cut map and skips the sentences.

The clip then carries a **shot sheet**, e.g. `TikTok import “skate trick”. 4 shots: 1: 0.0-1.8s title card; 2: 1.8-9.4s skater pushes along a kerb; … . Cut points: 1.8s, 9.4s, 17.2s.` Every shot boundary also lands on the timeline as a labelled marker. The assistant reads that sheet as ground truth about the clip's content *and* structure: it splits at the listed cut points when you ask it to cut, and it avoids splitting mid-shot when the request is about a subject. Re-importing the same link is a fresh import; the sheet is metadata, so it rides with project files and browser storage like clip descriptions.

Both platforms change their scraping surfaces often, so the resolver degrades loudly: when TikTok or YouTube refuses a stream the panel says so and points at dropping the same file onto the editor, which uses the identical local decode path. Links longer than 5 minutes, or files over the 55 MB proxy limit, are refused with an explanation rather than half-imported. The importer takes YouTube and TikTok only; Instagram has no keyless media path and stays in the Style & reference flow.

Asking in plain language works too: “import this tiktok https://…”, “add this youtube short https://… to the timeline”, “grab this reel <url> at 12”. The assistant returns a single `importClip` command and the browser runs exactly the same pipeline (the offline planner understands these phrases with no API key). A link asked for with copy/recreate/remake wording still routes to the style-decode path instead, because that is a different job.

## Timeline templates — saved `.cue` files

A template is a saved timeline, not just a style recipe. **Save timeline as .cue** in the editor header downloads a JSON-based `.cue` file containing the edit plus the original media bytes, so it opens with real images in place on any device. **Editor settings → Save as template** keeps the same file in the browser's template library.

Open one from **Templates → Timeline files → Open & edit**, use the header's **Open .cue** button, or drop the file onto the editor. The timeline comes back with undo available; select an image and **Replace image** swaps the picture while its cut length, position and effects stay put, or **Remove image** deletes it. Export normally to get a standard `.mp4` — the custom extension is only for the editable project file, never for the rendered video.

## Free media providers

The **Find** tool aggregates openly licensed media. Everything works with no key or account; add optional free keys to improve quality and unlock animated stickers.

| Provider | What it supplies | Key |
| --- | --- | --- |
| [Openverse](https://openverse.org/) | CC-licensed photos, transparent PNG stickers, and music/audio (sourced from Flickr, Jamendo, Freesound and others) | none |
| [free-sfx-library](https://github.com/Robj1925/free-sfx-library) | 7,863 CC0/public-domain sound effects (whooshes, risers, impacts, pops, clicks, bass drops, vinyl scratches, coin pickups, foley, ambience) behind `/api/sfx/search` | none |
| [Wikimedia Commons](https://commons.wikimedia.org/) | Freely licensed video and stills | none |
| [Pexels](https://www.pexels.com/api/) | HD stock footage and photos | `PEXELS_API_KEY` (free) |
| [Pixabay](https://pixabay.com/api/docs/) | Stock footage and photos | `PIXABAY_API_KEY` (free) |
| [Google Images](https://programmablesearchengine.google.com/) | server env (`GOOGLE_API_KEY` + `GOOGLE_CSE_ID`) | Image search through the official Custom Search API — the query only; results download from their own hosts via the allowlist | Real Google image results, license-filtered by default |
| [Giphy](https://developers.giphy.com/) | Animated stickers and short MP4 loops | `GIPHY_API_KEY` (free) |

The **Music** tool also uses Jamendo (optional free client id) for weekly charts, plus the public TikTok feed and the YouTube Data API for viral-sound discovery. See [Music library](#music-library).

Set any of the keys in `.env.local` (see `.env.example`) and restart the dev server. The Find panel shows which sources are active, and each result displays its license, author, and a link to the original page.

- **Images** come from Openverse first, then Wikimedia Commons, Pexels, and Pixabay when configured.
- **Video** comes from Wikimedia Commons, with Pexels/Pixabay/Giphy added when configured. Commons is the only no-key source with real footage.
- **Stickers** use transparent PNGs from Openverse; a Giphy key adds animated stickers.
- **Music** uses Openverse audio (CC-licensed tracks and sound effects). You can preview a track before adding it; it lands on an audio lane.

Downloads go through `/api/assets/download`, which only proxies HTTPS URLs returned by the search route (or known media CDNs). Files are decoded locally — nothing you import is uploaded. Check each result's license before publishing.

## Music library

The editor's **Music** tool (rail button 4) is a dedicated music shelf with four views.

- **Trending** — with `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` this tab is Spotify: the feed and the official Search API when you type. Each row shows cover, artist, mood, the API's exact duration, popularity as `PEAK <n>` and the track's **peak window** (the last 40% of the track, 12 to 60 seconds, the loudest stretch most edits cut to). **Add to A1** extracts that one track server-side (Spotify for the metadata, yt-dlp for the audio bytes, ffmpeg for the tagged mp3) and adds it to an audio lane as a single undo step. Needs the system `ffmpeg` and the yt-dlp binary the `youtube-dl-exec` dependency installs (see [`.env.example`](.env.example)). Platform-owned audio is yours to license, so the row keeps **Find licensed match**; without Spotify keys the tab is exactly the creator-safe feed it has always been, Jamendo weekly charts with `JAMENDO_CLIENT_ID` and openly licensed Openverse audio with no key at all.
- **Viral sounds** — a discovery feed of sounds trending on TikTok (public feed, no key, region selectable) and YouTube (trending music chart, needs `YOUTUBE_API_KEY`). You can preview or open the source and use **Find licensed match** to search creator-safe music. These tracks are licensed to the platforms, so Cue never downloads or imports their audio — they are discovery only. Public charts can be slow, rate-limited or blocked; the panel degrades to a clear empty state instead of failing.
- **Effects** — free, licensed sound effects for cuts and hits: whoosh, riser, impact, bass drop, swipe, click, pop, glitch, vinyl scratch and applause presets, searched through the same allowlisted proxy as music. The search runs against the **free-sfx-library** first, 7,863 CC0/public-domain sounds with a machine-readable catalogue (`CATALOG.csv`: path, category, duration, format), ranked by filename, category and source with a synonym table, short sounds first; when the catalogue cannot be reached the shelf degrades to the Openverse audio search instead of failing. **Add** places one at the playhead on A1; **On cuts** drops one copy on audio lane 2 at every cut boundary in the timeline, as a single undoable step. This is the legitimate way to punctuate an edit; platform sounds stay discovery-only because their audio belongs to the platforms.
- **From clip** — pick any imported video or audio clip and press **Identify with AI**. Cue cuts a 12-second WAV sample locally and sends it straight from your browser to Gemini using a key pasted in that panel (the same browser-direct BYOK pattern as AI Media). It reports title, artist, genre, mood, BPM and a confidence score. If the key is missing, the provider fails, or there is no confident match, Cue **automatically extracts the clip's audio onto A1 instead** — the extraction is local and works offline. The manual **Extract audio** button does the same thing without AI.

`/api/music/trending` aggregates the feeds (`view=licensed|viral|clip`, `collection`, `platform`, `region`, `q`, `refresh`) and caches results for 5–10 minutes. Licensed URLs are registered in the same short-lived allowlist the asset proxy uses, so downloads still go through `/api/assets/download`. The Gemini key and audio sample never touch a Cue route and are not persisted. An AI identification is a *suggestion*, not a licence — always use a matched licensed track for anything you publish.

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
- The assistant can drive every local editing feature — trim/split/remove a range/move/merge, chroma-key and shape cutouts, filters, manual grades, stackable effects, transitions, keyframes, counters and preset animations, freeze/reverse/loop/speed ramps, reframe, stabilisation, blend modes, audio cleanup, markers, text/sticker overlays, multi-track audio, frame presets, undo/redo and export — plus free stock media from the Find providers. Requests that name no clip — "grade everything", "make the whole video warmer", "make it blue" — apply to every clip at once; name a clip ("clip 2") or select one to override. It cannot generate new pixels or run a trained vision/segmentation model: cutout, grade, reframe and stabilisation are deterministic canvas heuristics. Use the **AI Media** panel for model-backed still cutouts, upscaling, generation, outpainting and clip descriptions; it cannot invent video footage or render formats other than MP4. Imported stock must be playable by the browser; rare codecs listed by a provider may not decode. Generated speech and scripts come from the **Voice** tool, and musical beat detection from the timeline's audio properties, not from the chat command vocabulary. When a clip has a description (see **Describe clip**), the planner reads it as ground truth about the clip's contents and uses it to pick the right clip for a request; clips without one are judged by name, kind, duration and size only. Topic requests ("make a 5 minute video on Malala Yousufzai") run the full Brief pipeline from the chat box: the reply is a single `buildBrief` command, the browser plans beats, pulls a freely-licensed still per beat, and lands the whole cut (motion, dissolves, captions, optional music) as one undoable step — a first pass you refine, not a finished film — Cue cannot generate or film new footage, and free libraries carry almost no footage of named people, so a named-subject request comes back as stills from Wikimedia Commons with captions and music.
- Style decoding samples at most 72 frames (up to ~4 samples/second for short files, coarser for long ones). It infers a *visual* editing style (cuts, pace, grade, captions, frame) — it does not recognise faces/objects or generate new footage. A local file additionally runs the replay analysis: audio beat detection where decodable, visual cut rhythm as a fallback, plus effect/overlay estimates from rendered pixels. Those estimates are not the original authoring values. Rebuild maps the style onto the clips you already have; social platforms frequently block link playback, so the local-file fallback is the reliable path.
- The local cutout, grade, reframe, stabilisation and named FX are deterministic canvas/CSS effects, not trained models. **Auto cutout** samples the frame's corners, so it works best on a plain backdrop; **Outline** is an edge heuristic rather than body tracking; **Auto reframe** follows image contrast rather than a detected person or object; **Stabilisation** cancels translation only (no rotation, perspective or rolling-shutter correction); beat markers come from local waveform peaks. The optional **AI Media** tools add real model-backed still cutout, 4× image upscaling, generation and outpainting, but only when you supply a key and explicitly trigger the request. Video cutout there is frame-only. True video mattes/segmentation, optical-flow frame interpolation, avatars/talking heads, eye-contact correction, AI retouch, full voice changing, lyrics and gyro-style stabilisation remain unimplemented. Speed ramps use integrated Montage / Hero / Bullet curves without optical-flow frame interpolation.
- Browser voice quality and available voices depend on the operating system. It requires sharing this tab's audio and produces a WebM recording; server providers return MP3/WAV directly.
- Link imports accept public YouTube and TikTok posts only, up to 5 minutes and under the proxy's 55 MB file limit. Platforms block scraping intermittently: when that happens the panel says so and the same video dropped onto the editor decodes identically. The 10-second still pass is capped at 12 frames (about the first two minutes), so a very long clip's later shots carry no vision sentence; the cut map still covers the whole clip. Stills are only read by a vision model when you paste a key in the Clips panel, without one the import, cut map and markers all work, and the shot sheet just says the frames were not read.
- Caption timing is word-accurate with ElevenLabs. Other providers estimate timing from script length, so it can drift slightly from the spoken audio.

## Project structure (for contributors)

The edit is a single typed state machine; the chat UI and the manual toolbar both dispatch into it.

- `lib/quick.ts` — media types, timeline math, canvas drawing, MIME helpers.
- `lib/voice/` — speech provider adapters, caption timing, browser capture, and provider catalogue.
- `lib/music/spotify.ts` — the Spotify Web API client (client-credentials token cache, trending + search, track metadata).
- `lib/music/extract.ts` — the track extraction pipeline: Spotify metadata, yt-dlp for the audio bytes, ffmpeg for the tagged mp3 in a temp dir.
- `app/api/music/extract/route.ts` — streams one extracted track back to the browser, then deletes the temp file.
- `app/api/voice/route.ts` — server-side BYOK speech generation and ElevenLabs voice listing.
- `lib/assets.ts` — asset types, provider metadata, MIME helpers shared by UI and API.
- `lib/assets/providers.ts` — free-provider adapters (Openverse, Commons, Pexels, Pixabay, Giphy) and result aggregation.
- `lib/sfx/library.ts`, the free-sfx-library catalogue (fetch, parse, cache, synonym-aware ranking; every result URL allowlisted for the download proxy).
- `app/api/sfx/search/route.ts`, the CC0 sound-effect search the Effects shelf and the assistant's audio queries use first.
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
- `lib/assistant/types.ts`, the `AssistantCommand` vocabulary (including `useAsset` and `importClip`), stock candidate/attribution types, shot sheets on clip descriptors, and chat/message types.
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
- `lib/brief/types.ts` / `lib/brief/plan.ts` — the Brief → cut beat-plan shapes and the deterministic offline planner.
- `lib/brief/build.ts` — builds a brief cut in the browser: beat-by-beat stock search, proxy download, local decode, Ken Burns keyframes, captions, music — as ONE undoable batch.
- `components/editor/BriefPanel.tsx` — Brief tool UI: topic, runtime, music toggle, live progress.
- `app/api/brief/route.ts` — model beat planning; always falls back to the local planner (no key required).
- `app/api/assistant/route.ts` — chat endpoint: runs the LangGraph graph.
- `lib/style/types.ts` — the language-to-edit `StyleRecipe` and `DecodedStyle` shapes.
- `lib/style/catalog.ts` — built-in named styles and their aliases, cues and editing numbers.
- `lib/style/decode.ts` — scores a typed request against the catalog and applies explicit modifiers.
- `lib/style/apply.ts` — turns a recipe into ordinary editor state in one undoable rebuild.
- `lib/style/validate.ts` — bounds-checks model-written recipes and formats the decoded readout.
- `app/api/style/decode/route.ts` — optional BYOK decoding for styles outside the catalog.
- `lib/reference/link.ts` — IG/TikTok/direct URL classification, redirect validation and metadata scraping.
- `lib/clips/resolve.ts` — server: YouTube/TikTok post → metadata plus an allowlisted media URL (TikTok JSON endpoint, public Invidious streams).
- `app/api/clips/resolve/route.ts` — the resolve endpoint the importer calls.
- `lib/clips/sample.ts` — browser: a still every `interval` seconds (plus the opening frame) from a decoded clip.
- `lib/clips/import.ts`, the whole pipeline: resolve, proxy download, decode, stills, cut detection, optional vision reads, shot sheet, plus the one-batch editor actions.
- `lib/clips/studio.ts` — `useClipImporter` hook owning import state outside the panel.
- `components/editor/ClipsPanel.tsx`, the Clips AI surface: link field, in-memory vision key, still contact sheet, cut list, shot sheet.
- `app/api/reference/route.ts` — resolves a reference link into metadata plus a same-origin media proxy URL.
- `app/api/reference/media/route.ts` — allowlisted, Range-aware byte proxy for canvas-safe media.
- `lib/reference/analyze.ts` — browser-side frame sampling: cuts, pace, transitions, palette, grade, contact sheet.
- `lib/reference/rebuild.ts` — maps a `StyleProfile` onto `EditorCore` as one undoable edit.
- `lib/reference/studio.ts` — `useReferenceStudio` hook owning decode state outside the panel.
- `components/ReferencePanel.tsx` — AI Editor panel: link/file input, style preview, exact-replay recipe/readback, rebuild options, quick edits.
- `lib/replay/` — browser-local replay engine: `analyze.ts` orchestration, `beats.ts` audio/visual beat grid, `visual.ts` recipe decoding, `rebuild.ts` recipe → one undoable `EditorCore`, `types.ts` serialisable recipe schema.
- `app/api/reference/interpret/route.ts` — optional model-written style name and tips from profile numbers.
- `components/VideoEditor.tsx` — orchestrator: playback, preview canvas, import, export, chat state.
- `components/ChatPanel.tsx` — chat UI, suggestions, clip chooser, action cards.
- `components/EditorTimeline.tsx` — timeline UI, trim handles, and editing toolbar.
- `components/Landing.tsx` — the landing page: hero split (copy + a pure-CSS miniature of the editor), the five auto edits, the assistant, styles and brief, and the local-first claim.

To add a new AI-editable operation: add an action to `EditorAction` and handle it in `lib/editor/reducer.ts`, add a command type and resolver case in `lib/assistant/`, add it to the prompt and local planner, then expose a button in `EditorTimeline` or a phrase in `ChatPanel`. Because both surfaces use the same reducer, the change works from chat and from the toolbar automatically.

## Stack

Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Lucide icons, LangGraph for assistant orchestration. Rendering uses canvas `captureStream()`, WebAudio, and `MediaRecorder`.
