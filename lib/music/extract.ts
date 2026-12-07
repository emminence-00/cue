/**
 * Server-side extraction for a platform-owned track: the tuksik
 * `spotify-downloader` pipeline with a fetcher that still runs.
 *
 *   Spotify API  → title, artist, album, cover, duration, uri
 *   yt-dlp       → the audio bytes (YouTube search, then bestaudio download)
 *   ffmpeg       → mp3 with ID3 tags and the Spotify cover as attached_pic
 *
 * The original module drives `youtube-mp3-downloader`, whose `get_video_info`
 * request has been dead since 2015, so the fetcher is replaced rather than
 * patched: yt-dlp itself, shipped by the maintained `youtube-dl-exec` wrapper
 * (it downloads the binary on install) plus the system ffmpeg. Everything is
 * written under `os.tmpdir()` — never inside the repo — and deleted as soon
 * as the bytes have been streamed back, on any failure, or by the sweeper if
 * the browser hangs up mid-stream.
 *
 * The route (`app/api/music/extract/route.ts`) is the only caller: extraction
 * is an explicit, user-initiated click in the Music panel, and the mp3 comes
 * back over HTTP as an attachment instead of through the asset proxy.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as ytDlp from "youtube-dl-exec";
import { assetFileName } from "@/lib/assets";
import { hasSpotifyKeys, spotifyTrack, spotifyTrackId, type SpotifyTrackMeta } from "./spotify";

/** The wrapper exposes its binary path through an untyped constants bag. */
const wrapper = ytDlp as unknown as { constants?: { YOUTUBE_DL_PATH?: string } };

const SEARCH_TIMEOUT_MS = 90_000;
const DOWNLOAD_TIMEOUT_MS = 300_000;
const FFMPEG_TIMEOUT_MS = 180_000;
const COVER_TIMEOUT_MS = 20_000;
/** A full album track is fine; a two-hour DJ set is not. */
const MAX_AUDIO_BYTES = 40 * 1024 * 1024;
const MAX_COVER_BYTES = 6 * 1024 * 1024;
/** Captured child output is diagnostics only — do not buffer a whole download. */
const MAX_OUTPUT_BYTES = 400_000;
/** Temp folders left behind by an aborted stream are swept on the next run. */
const STALE_MS = 30 * 60 * 1000;
const PREFIX = "cue-music-";

export interface ExtractedTrack {
  uri: string;
  filePath: string;
  fileName: string;
  bytes: number;
  mime: string;
  title: string;
  artist: string;
  album: string;
}

/* ------------------------------------------------------------------ */
/* Binaries                                                            */
/* ------------------------------------------------------------------ */

function envPath(name: string): string {
  return (process.env[name] ?? "").trim();
}

/**
 * ffmpeg at its usual absolute paths, or wherever `FFMPEG_PATH` points. The
 * bare name is the last resort so PATH still counts on Linux.
 */
export function ffmpegPath(): string {
  const fromEnv = envPath("FFMPEG_PATH");
  if (fromEnv) return fromEnv;
  for (const candidate of ["/usr/local/bin/ffmpeg", "/opt/homebrew/bin/ffmpeg", "/usr/bin/ffmpeg"]) {
    if (existsSync(candidate)) return candidate;
  }
  return "ffmpeg";
}

/** yt-dlp, from `YT_DLP_PATH` or the binary the wrapper installed. */
export function ytDlpPath(): string {
  const fromEnv = envPath("YT_DLP_PATH");
  if (fromEnv) return fromEnv;
  return wrapper.constants?.YOUTUBE_DL_PATH || "yt-dlp";
}

function missingBinary(binary: string, hint: string): Error {
  return new Error(`${binary} was not found. ${hint}`);
}

/** Both binaries are checked before any network call, so the panel is told
 *  what is missing on this machine instead of failing half-way through. */
function preflight(): void {
  if (!existsSync(ffmpegPath())) {
    throw missingBinary("ffmpeg", "Install it (brew install ffmpeg) or set FFMPEG_PATH.");
  }
  if (!existsSync(ytDlpPath())) {
    throw missingBinary("yt-dlp", "Run `npm install` in the Cue folder — it ships the binary — or set YT_DLP_PATH.");
  }
}

/* ------------------------------------------------------------------ */
/* Child processes                                                     */
/* ------------------------------------------------------------------ */

interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

function run(binary: string, args: string[], options: { timeoutMs: number; cwd?: string }): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(binary, args, {
        stdio: ["ignore", "pipe", "pipe"],
        timeout: options.timeoutMs,
        killSignal: "SIGKILL",
        cwd: options.cwd,
        env: { ...process.env, NO_COLOR: "1" },
      });
    } catch (cause) {
      reject(new Error(`Could not start ${binary} (${cause instanceof Error ? cause.message : String(cause)}).`));
      return;
    }

    let stdout = "";
    let stderr = "";
    const capture = (stream: "stdout" | "stderr") => (chunk: Buffer) => {
      if (stream === "stdout") stdout += chunk.toString("utf8");
      else stderr += chunk.toString("utf8");
    };
    // Diagnostics only — never let a long download grow the buffer.
    const clip = (text: string) => text.slice(0, MAX_OUTPUT_BYTES);
    child.stdout?.on("data", capture("stdout"));
    child.stderr?.on("data", capture("stderr"));
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(new Error(error.code === "ENOENT" ? missingBinary(binary, "It is not on this machine's PATH.").message : `Could not run ${binary} (${error.message}).`));
    });
    child.on("close", (code, signal) => resolve({ code, signal, stdout: clip(stdout), stderr: clip(stderr) }));
  });
}

/** Last useful line of a tool's stderr, which is where it explains itself. */
function tail(text: string): string {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return (lines[lines.length - 1] ?? "").slice(0, 200);
}

function failure(label: string, result: RunResult): Error {
  const reason = tail(result.stderr) || tail(result.stdout) || `exit ${result.code ?? "unknown"}`;
  const stopped = result.signal ? " (stopped: the operation timed out)" : "";
  return new Error(`${label} failed: ${reason}${stopped}`);
}

/**
 * YouTube extraction is deprecated without a JavaScript runtime, and formats
 * go missing without one. Node is the runtime this route already runs on, so
 * it is named explicitly; an older yt-dlp that has no such flag drops it once.
 */
const JS_RUNTIME_ARGS = ["--js-runtimes", "node"];

async function runYouTube(args: string[], options: { timeoutMs: number; cwd?: string }): Promise<RunResult> {
  const withRuntime = await run(ytDlpPath(), [...JS_RUNTIME_ARGS, ...args], options);
  if (withRuntime.code === 0) return withRuntime;
  if (!/no such option|unrecognized argument/i.test(withRuntime.stderr)) return withRuntime;
  return run(ytDlpPath(), args, options);
}

/* ------------------------------------------------------------------ */
/* YouTube search                                                      */
/* ------------------------------------------------------------------ */

interface YtSearchEntry {
  id?: string;
  title?: string;
  url?: string;
  duration?: number;
  channel?: string;
}

interface YtCandidate {
  id: string;
  title: string;
  url: string;
  duration: number | null;
  channel: string;
}

function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(official|video|audio|lyrics?|hd|hq|full|version|remaster(ed)?|visualizer|slowed|sped up)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(value: string): string[] {
  return normalise(value).split(" ").filter((token) => token.length > 2);
}

/** Prefer the upload whose title and length agree with Spotify's metadata. */
function scoreCandidate(candidate: YtCandidate, meta: SpotifyTrackMeta): number {
  const expected = new Set([...tokens(meta.title), ...tokens(meta.artist)]);
  if (expected.size === 0) return 0;
  const have = new Set(tokens(candidate.title));
  let matched = 0;
  for (const token of expected) if (have.has(token)) matched++;
  let score = matched / expected.size;

  const expectedSeconds = meta.durationMs / 1000;
  if (meta.durationMs > 0 && candidate.duration) {
    const drift = Math.abs(candidate.duration - expectedSeconds);
    if (drift > 20) score -= Math.min(0.5, drift / expectedSeconds);
  }
  if (!meta.title || !candidate.channel) return score;
  if (normalise(candidate.channel).includes(normalise(meta.artist.split(",")[0] ?? ""))) score += 0.1;
  return score;
}

async function findYouTubeMatch(meta: SpotifyTrackMeta): Promise<YtCandidate> {
  const query = `${meta.title} ${meta.artist}`.slice(0, 160);
  const result = await runYouTube(
    [
      `ytsearch5:${query}`,
      "--flat-playlist",
      "--dump-single-json",
      "--no-playlist",
      "--no-warnings",
      "--no-progress",
      "--ignore-config",
    ],
    { timeoutMs: SEARCH_TIMEOUT_MS },
  );
  if (result.code !== 0) throw failure("YouTube search", result);

  let entries: YtSearchEntry[] = [];
  try {
    const json = JSON.parse(result.stdout) as { entries?: YtSearchEntry[] };
    entries = Array.isArray(json.entries) ? json.entries : [];
  } catch {
    throw new Error("YouTube search returned an unreadable result.");
  }

  const candidates: YtCandidate[] = entries
    .map((entry) => ({
      id: String(entry.id ?? ""),
      title: String(entry.title ?? ""),
      url: String(entry.url ?? ""),
      duration: Number.isFinite(entry.duration) ? Number(entry.duration) : null,
      channel: String(entry.channel ?? ""),
    }))
    .filter((entry) => entry.id && entry.url);

  const best = candidates
    .map((candidate) => ({ candidate, score: scoreCandidate(candidate, meta) }))
    .sort((a, b) => b.score - a.score)[0];
  if (!best) throw new Error(`No YouTube match for “${meta.title}”.`);
  return best.candidate;
}

/* ------------------------------------------------------------------ */
/* Download + encode                                                   */
/* ------------------------------------------------------------------ */

function findDownloaded(dir: string, prefix: string): string | null {
  const files = readdirSync(dir)
    .filter((name) => name.startsWith(prefix))
    .map((name) => ({ name, size: statSync(join(dir, name)).size }))
    .filter((file) => file.size > 0)
    .sort((a, b) => b.size - a.size);
  return files[0] ? join(dir, files[0].name) : null;
}

/** yt-dlp fetches the raw audio stream; ffmpeg does the transcoding. */
async function downloadAudio(url: string, dir: string): Promise<string> {
  const result = await runYouTube(
    [
      url,
      "-f",
      "bestaudio/best",
      "--no-playlist",
      "--no-warnings",
      "--no-progress",
      "--ignore-config",
      "--no-embed-metadata",
      "--max-filesize",
      String(MAX_AUDIO_BYTES),
      "-o",
      "source.%(ext)s",
    ],
    { timeoutMs: DOWNLOAD_TIMEOUT_MS, cwd: dir },
  );
  if (result.code !== 0) throw failure("Audio download", result);
  const path = findDownloaded(dir, "source.");
  if (!path) throw new Error("yt-dlp did not leave an audio file behind.");
  return path;
}

/** Spotify's album art, saved next to the audio for ffmpeg to embed. */
async function fetchCover(meta: SpotifyTrackMeta, dir: string): Promise<string | null> {
  if (!meta.thumb) return null;
  try {
    const res = await fetch(meta.thumb, {
      signal: AbortSignal.timeout(COVER_TIMEOUT_MS),
      cache: "no-store",
      headers: { "User-Agent": "CueEditor/0.1" },
    });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0].toLowerCase();
    if (!type.startsWith("image/")) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.byteLength > MAX_COVER_BYTES) return null;
    const extension = type === "image/png" ? "png" : "jpg";
    const path = join(dir, `cover.${extension}`);
    writeFileSync(path, bytes);
    return path;
  } catch {
    // A track without embedded art still extracts; the cover is a bonus.
    return null;
  }
}

/** ffmpeg: mp3 + ID3 tags, with the Spotify cover as an attached picture. */
async function encodeMp3(source: string, cover: string | null, meta: SpotifyTrackMeta, dir: string): Promise<string> {
  const output = join(dir, "track.mp3");
  const tags: Array<[string, string]> = [
    ["title", meta.title],
    ["artist", meta.artist],
    ["album_artist", meta.artist],
    ["album", meta.album],
  ];
  if (meta.year) tags.push(["date", meta.year]);

  const args = ["-y", "-v", "error", "-i", source];
  if (cover) args.push("-i", cover, "-map", "0:a:0", "-map", "1:v:0");
  else args.push("-map", "0:a:0");
  args.push("-c:a", "libmp3lame", "-b:a", "192k");
  if (cover) args.push("-c:v", "mjpeg", "-disposition:v", "attached_pic");
  args.push("-id3v2_version", "3");
  for (const [key, value] of tags) args.push("-metadata", `${key}=${value}`);
  args.push(output);

  const result = await run(ffmpegPath(), args, { timeoutMs: FFMPEG_TIMEOUT_MS, cwd: dir });
  if (result.code !== 0) throw failure("MP3 encode", result);
  if (!existsSync(output) || statSync(output).size === 0) throw new Error("ffmpeg did not produce an mp3.");
  return output;
}

/* ------------------------------------------------------------------ */
/* Jobs                                                               */
/* ------------------------------------------------------------------ */

const inFlight = new Set<string>();
const tempDirs = new Map<string, string>();

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), PREFIX));
}

/** Folders whose response already went out, or never did, get a second chance. */
function sweepStale(): void {
  const now = Date.now();
  for (const [filePath, dir] of tempDirs) {
    let at = 0;
    try {
      at = statSync(dir).mtimeMs;
    } catch {
      /* Already gone. */
    }
    if (at && now - at > STALE_MS) {
      tempDirs.delete(filePath);
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* Nothing to clean. */
      }
    }
  }
}

/**
 * Extract one Spotify track into a temp mp3. One job per track: a second
 * request for the same uri is refused rather than racing two yt-dlp runs.
 */
export async function extractSpotifyTrack(uri: string): Promise<ExtractedTrack> {
  const id = spotifyTrackId(uri);
  if (!id) throw new Error("That is not a Spotify track link.");
  if (!hasSpotifyKeys()) {
    throw new Error("Spotify keys are not configured (SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET).");
  }
  if (inFlight.has(id)) {
    throw new Error("That track is already being extracted — wait for it to finish.");
  }

  preflight();
  sweepStale();
  inFlight.add(id);

  let dir = "";
  try {
    const meta = await spotifyTrack(id);
    dir = makeTempDir();
    const match = await findYouTubeMatch(meta);
    const source = await downloadAudio(match.url, dir);
    const cover = await fetchCover(meta, dir);
    const mp3 = await encodeMp3(source, cover, meta, dir);

    tempDirs.set(mp3, dir);
    return {
      uri: meta.uri,
      filePath: mp3,
      fileName: assetFileName({ title: `${meta.title} - ${meta.artist}`, mime: "audio/mpeg" }),
      bytes: statSync(mp3).size,
      mime: "audio/mpeg",
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
    };
  } catch (cause) {
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* The sweeper will get it. */
      }
    }
    throw cause;
  } finally {
    inFlight.delete(id);
  }
}

/** Drop the temp folder once the mp3 has been streamed (or has failed). */
export async function releaseExtraction(track: ExtractedTrack): Promise<void> {
  const dir = tempDirs.get(track.filePath);
  tempDirs.delete(track.filePath);
  try {
    rmSync(dir ?? join(track.filePath, ".."), { recursive: true, force: true });
  } catch {
    /* Nothing to clean. */
  }
}