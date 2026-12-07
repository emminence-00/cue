import type { NextConfig } from "next";

/**
 * Multi-threaded FFmpeg.wasm needs a cross-origin-isolated page so that
 * SharedArrayBuffer is available. Single-threaded WASM (the default) does not,
 * and enabling COEP: require-corp globally would break third-party thumbnails
 * used by the Find/Reference panels, so the headers are opt-in via
 * FFMPEG_MULTITHREAD=1. See lib/ffmpeg/README.md for the full setup.
 */
const multithread = process.env.FFMPEG_MULTITHREAD === "1";

const isolationHeaders = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The dev-tools badge sits over the timeline status bar; this is a design
  // surface, so it stays off in development too.
  devIndicators: false,
  // The yt-dlp wrapper resolves its binary with __dirname, so it has to be
  // required from node_modules at runtime instead of being bundled.
  serverExternalPackages: ["youtube-dl-exec"],
  headers() {
    return multithread ? [{ source: "/:path*", headers: isolationHeaders }] : [];
  },
};

export default nextConfig;
