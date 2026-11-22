# Local FFmpeg rendering layer

This directory is Cue's FFmpeg.wasm engine. It is **client-only**: imported media never
leaves the browser. The editor UI has not been wired to it yet (that integration touches
shared files owned by another in-flight change), but every spec-level primitive lives here
behind the dependency-free contract in `types.ts`.

## Files

| File | Responsibility |
| --- | --- |
| `types.ts` | Shared contracts: probes, export settings, progress, errors, timeline shapes, client/workspace interfaces |
| `execution.ts` | Explicit execution-mode split (`client-wasm` vs documented `server-worker`) and size/duration thresholds |
| `errors.ts` | Error taxonomy, FFmpeg stderr classification, memory preflight guard |
| `probe.ts` | Browser-based ffprobe equivalent (metadata, fps/VFR estimate, codec guess) |
| `normalize.ts` | VFR → CFR, even dimensions, pixel format and audio normalisation arguments |
| `filterGraph.ts` | Deterministic timeline → `-filter_complex` compiler with explicit stream labels and `-map` flags |
| `client.ts` | FFmpeg.wasm loader, MEMFS facade, progress and cancellation |
| `workspace.ts` | Per-job MEMFS directory layout and cleanup |
| `export.ts` | Pipeline orchestration, progress fan-out and download helper |

## Setup

Dependencies are declared in `package.json`: `@ffmpeg/ffmpeg`, `@ffmpeg/util`, `@ffmpeg/core`.
The single-threaded core is copied into `public/ffmpeg/` so it is same-origin:

```
public/ffmpeg/ffmpeg-core.js
public/ffmpeg/ffmpeg-core.wasm
```

To refresh it:

```bash
cp node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.* public/ffmpeg/
```

Override the core location with `NEXT_PUBLIC_FFMPEG_CORE_BASE` (e.g. a CDN base URL).
Nothing is uploaded in either case; only the engine binaries are fetched.

## Multi-threaded WASM (optional)

Single-threaded WASM needs no cross-origin isolation and is the default, so the app's
third-party thumbnails keep working. To opt into the multi-threaded core:

1. Install `@ffmpeg/core-mt` and copy `dist/esm/ffmpeg-core.{js,wasm,worker.js}` to
   `public/ffmpeg-mt/`.
2. Set `FFMPEG_MULTITHREAD=1` when starting Next.js. `next.config.ts` then emits
   `Cross-Origin-Opener-Policy: same-origin`,
   `Cross-Origin-Embedder-Policy: require-corp` and
   `Cross-Origin-Resource-Policy: same-origin` on every route, enabling
   `SharedArrayBuffer`.
3. Audit remote images used by the Find/Reference panels: with `require-corp` they must
   be served with CORS or CORP headers, or proxied through the existing same-origin
   `/api/assets/download` and `/api/reference/media` routes.
4. Point `NEXT_PUBLIC_FFMPEG_CORE_MT_BASE` at the MT core directory if it is not
   `/ffmpeg-mt`.

`selectExecutionMode()` reports `multithread: true` only when `crossOriginIsolated` is
actually true in the browser.

## Wiring into the editor (pending)

`renderProject()` is the single entry point. When the shared UI files are free, the export
button in `components/VideoEditor.tsx` should:

1. Collect the current `EditorCore` and the `File` objects held in IndexedDB.
2. Call `renderProject({ timeline: core, files, settings, signal, onProgress })`.
3. Forward `RenderProgress` to the existing progress indicator and `formatRenderError()`
   to the existing error banner.
4. Call `downloadRender(result)` on success.

`EditorCore` already satisfies the structural `CompileInput` shape, so no editor types
need to change. `ExportSettings` is intentionally a separate persisted record so it can
be added to project JSON without touching the reducer.

## Known limitations

- The browser probe cannot enumerate streams the way ffprobe can. Video codecs and
  `audioCodec` are guessed from MIME type/extension, so a silent video clip may be
  reported as having audio. Because FFmpeg filter graphs require every referenced
  stream to exist, such a mismatch makes the render fail with `FFMPEG_FAILED`.
  If a source is known to be silent, set its probe's `audioCodec` to `null` before
  calling `renderProject()` (or omit the clip from `files`). A future build can
  replace the guess with an explicit per-clip "has audio" toggle in the media bin.
- `drawtext` has no fontconfig in FFmpeg.wasm; pass `font` to `renderProject()` so a
  font file is written into the job workspace and referenced via `fontPath`.

## Guardrails

- `guardMemory()` preflights estimated peak RAM before ffmpeg starts.
- `errorFromFFmpeg()` maps codec, corruption, OOM, quota and generic failures to the
  `RenderErrorCode` taxonomy; `formatRenderError()` turns them into user-facing copy.
- `createWorkspace()` gives every render an isolated MEMFS directory; `dispose()` removes
  intermediates even when the render fails or is cancelled.
- AbortSignal cancellation terminates the ffmpeg process and yields `CANCELLED`.
