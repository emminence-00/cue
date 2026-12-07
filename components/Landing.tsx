"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowRight,
  AudioLines,
  Download,
  Highlighter,
  KeyRound,
  Layers,
  Lock,
  Play,
  Scissors,
  Sparkles,
  Type,
  WandSparkles,
} from "lucide-react";

/**
 * The Cue landing page. One system, carried from the editor: near-black, hairline
 * rules, mono timecodes, and the timeline's own material — waveforms, segments,
 * a playhead. Every visual is live HTML; the page ships no photographs and makes
 * no claim the editor does not back.
 */

/**
 * The waveform lane. Deterministic (pure index math — identical on server and
 * client, no hydration drift): one strip of block glyphs shaped by three
 * interleaved envelopes, the way a real track reads in Cue's timeline.
 */
const WAVE_GLYPHS = "▁▂▃▄▅▆▇█";
const WAVE_ROWS = 9;
const WAVE_COLS = 220;

function buildWaveRows(): string[] {
  const out: string[] = [];
  for (let r = 0; r < WAVE_ROWS; r += 1) {
    const depth = r / (WAVE_ROWS - 1); // 0 top → 1 bottom
    let line = "";
    for (let c = 0; c < WAVE_COLS; c += 1) {
      const x = c / WAVE_COLS;
      const envelope =
        Math.sin(x * Math.PI * 9 + 0.4) * 0.55 +
        Math.sin(x * Math.PI * 23 - 1.1) * 0.3 +
        Math.sin(x * Math.PI * 47 + 2.2) * 0.15;
      const half = Math.abs(envelope) * 0.68;
      const edge = Math.abs(depth - 0.5) * 2; // 0 centre → 1 edge
      if (edge > half) {
        line += " ";
        continue;
      }
      line += WAVE_GLYPHS[Math.min(WAVE_GLYPHS.length - 1, Math.round((1 - edge) * (WAVE_GLYPHS.length - 1)))];
    }
    out.push(line);
  }
  return out;
}

/** 220 cols at 11px/4px tracking ≈ 2.3k px; three tiles cover any viewport. */
const WAVE_TILE = buildWaveRows().join("\n");
const WAVE_STRIP = [WAVE_TILE, WAVE_TILE, WAVE_TILE].join("\n");

/** The total length of the page the playhead runs across, in seconds. */
const HERO_DURATION = 21.5;

function seconds(total: number) {
  const s = Math.max(0, Math.min(total, HERO_DURATION));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
}

function WaveLane() {
  return (
    <div className="wave-lane" aria-hidden>
      <pre className="wave-lane__strip">{WAVE_STRIP}</pre>
    </div>
  );
}

/**
 * The signature. One playhead runs across the hero as you scroll, with a
 * timecode at its head reading where in the page you are — the same readout the
 * editor's transport bar carries.
 */
function Playhead() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const hero = el.parentElement;
    if (!hero) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const progress = Math.min(1, Math.max(0, window.scrollY / Math.max(1, hero.offsetHeight)));
      const w = hero.clientWidth;
      const line = el.firstElementChild as HTMLElement | null;
      const head = el.lastElementChild as HTMLElement | null;
      const x = progress * w;
      if (line) line.style.transform = `translateX(${x}px)`;
      if (head) head.style.transform = `translateX(${x}px)`;
      const time = el.querySelector<HTMLElement>(".playhead__time");
      if (time) time.textContent = `${seconds(progress * HERO_DURATION)} / ${seconds(HERO_DURATION)}`;
    };
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(place);
    };
    place();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="playhead" ref={ref} aria-hidden>
      <div className="playhead__line" />
      <div className="playhead__head">
        <span className="playhead__time">00:00.0 / 00:21.5</span>
      </div>
    </div>
  );
}

function Mark({ size = 22 }: { size?: number }) {
  return (
    <span className="flex items-end gap-[3px]" aria-hidden>
      {[9, 20, 13, size === 22 ? 25 : 22, 11].map((height, i) => (
        <span key={i} className="w-[3px] rounded-full bg-white" style={{ height }} />
      ))}
    </span>
  );
}

/** The real editor, in miniature: viewer, timeline, assistant. Pure CSS. */
function AppFrame() {
  return (
    <div className="mock-frame" aria-hidden>
      <div className="mock overflow-hidden rounded-[13px]">
      {/* top bar */}
      <div className="mock-bar">
        <span className="flex shrink-0 items-end gap-[2px]">
          {[6, 11, 8, 14, 7].map((h, i) => (
            <span key={i} className="w-[2px] bg-white" style={{ height: h }} />
          ))}
        </span>
        <span className="font-semibold text-ink">kyoto-cut</span>
        <span className="mock-dot" />
        <span className="hidden text-secondary sm:inline">autosave on · local</span>
        <span className="ml-auto rounded-[2px] bg-cta px-2 py-[3px] font-semibold text-onactive">Export</span>
      </div>

      <div className="flex">
        {/* tool rail */}
        <div className="hidden w-9 shrink-0 flex-col items-center gap-2.5 border-r border-line py-3 md:flex">
          {[Scissors, Layers, Type, AudioLines, Sparkles].map((Icon, i) => (
            <span key={i} className={`flex h-6 w-6 items-center justify-center rounded-[2px] ${i === 4 ? "bg-cta text-onactive" : "text-mute"}`}>
              <Icon size={12} strokeWidth={1.8} />
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-col lg:flex-row">
            {/* viewer */}
            <div className="min-w-0 flex-1 border-b border-line p-3 lg:border-b-0 lg:border-r">
              <div className="mock-view rounded-[2px]">
                <div className="mock-scene" />
                <span className="absolute left-2 top-2 font-mono text-[8px] text-white/60">16:9 · 1920×1080</span>
                <span className="absolute bottom-2 left-2 rounded-[2px] bg-black/50 px-1.5 py-0.5 font-mono text-[8px] text-white/80">
                  00:04.2
                </span>
                <span className="absolute inset-x-[30%] bottom-[16%] rounded-[2px] border border-white/25 bg-black/40 px-2 py-1 text-center text-[9px] font-semibold text-white">
                  KYOTO IN SPRING
                </span>
              </div>
              {/* transport */}
              <div className="mt-2 flex items-center gap-2 text-mute">
                <span className="flex h-6 w-6 items-center justify-center rounded-[2px] bg-cta text-onactive">
                  <Play size={10} fill="currentColor" />
                </span>
                <span className="font-mono text-[8px]">00:04.2 / 00:21.5</span>
                <span className="ml-auto h-[3px] w-24 rounded-full bg-line">
                  <span className="block h-full w-[19%] rounded-full bg-white" />
                </span>
              </div>
            </div>

            {/* assistant */}
            <div className="hidden w-[230px] shrink-0 flex-col gap-2 border-line p-3 xl:flex">
              <p className="text-[9px] font-semibold tracking-[0.08em] text-secondary">ASSISTANT · LOCAL</p>
              <div className="mock-chat-row">
                <span className="mock-bubble user">remove the silence</span>
                <span className="mock-bubble">
                  Analysing the clips’ audio locally and lifting the dead air out of the cut.
                </span>
                <span className="flex flex-wrap gap-1">
                  <span className="mock-chip">Removed 8.3s of silence</span>
                  <span className="mock-chip">3 cuts</span>
                </span>
              </div>
            </div>
          </div>

          {/* timeline */}
          <div className="border-t border-line">
            <div className="mock-ruler px-2">
              {["0:00", "", "0:05", "", "0:10", "", "0:15", "", "0:20", ""].map((label, i) => (
                <span key={i} className="flex-1">
                  {label}
                </span>
              ))}
            </div>
            <div className="space-y-1 p-2">
              <div className="mock-tl">
                <span className="seg" style={{ left: "0%", width: "19%" }}>
                  <span className="bars">
                    {[6, 9, 5, 8, 7, 10, 6, 9].map((h, i) => (
                      <i key={i} style={{ height: `${h * 10}%` }} />
                    ))}
                  </span>
                </span>
                <span className="seg" style={{ left: "20%", width: "14%" }}>
                  <span className="bars">
                    {[8, 5, 9, 6, 10, 7].map((h, i) => (
                      <i key={i} style={{ height: `${h * 10}%` }} />
                    ))}
                  </span>
                </span>
                <span className="seg" style={{ left: "35%", width: "24%" }}>
                  <span className="bars">
                    {[5, 8, 6, 10, 4, 9, 7, 6, 9, 5, 8].map((h, i) => (
                      <i key={i} style={{ height: `${h * 10}%` }} />
                    ))}
                  </span>
                </span>
                <span className="seg" style={{ left: "60%", width: "17%" }}>
                  <span className="bars">
                    {[9, 6, 10, 5, 8, 7, 10, 6].map((h, i) => (
                      <i key={i} style={{ height: `${h * 10}%` }} />
                    ))}
                  </span>
                </span>
                <span className="seg" style={{ left: "78%", width: "22%" }}>
                  <span className="bars">
                    {[5, 8, 4, 9, 6, 10, 5, 7, 4, 8, 6, 9, 5, 7, 6, 8, 4, 7, 9, 5].map((h, i) => (
                      <i key={i} style={{ height: `${h * 10}%` }} />
                    ))}
                  </span>
                </span>
                <span className="head" style={{ left: "19%" }} />
              </div>
              <div className="mock-tl !h-6">
                <span className="seg !border-dashed" style={{ left: "0%", width: "100%", background: "#0f0f0f" }}>
                  <span className="bars !opacity-70">
                    {[6, 5, 7, 4, 8, 6, 5, 7, 6, 4, 8, 5, 6, 7, 5, 6, 8, 4, 6, 7, 5, 6, 8, 5, 6, 7, 4, 6, 8, 5, 6, 7, 5, 8, 6, 4, 7, 5, 6, 8, 5, 6, 7, 5, 6, 4, 8, 5, 6, 7].map((h, i) => (
                      <i key={i} style={{ height: `${h * 11}%` }} />
                    ))}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}

const AUTO_EDITS = [
  {
    icon: Scissors,
    name: "Remove the silence",
    line: "Dead air goes, word tails stay. Each removal is padded so speech stays natural.",
    mock: (
      <div className="mock-tl">
        <span className="seg" style={{ left: "0%", width: "30%" }} />
        <span className="gap" style={{ left: "30%", width: "18%" }} />
        <span className="seg" style={{ left: "48%", width: "52%" }}>
          <span className="wave">
            {[8, 5, 9, 4, 7, 10, 5, 8, 6, 9, 4, 7, 8, 5, 9, 6, 7, 4, 8, 10, 6, 5, 9, 7].map((h, i) => (
              <i key={i} style={{ height: `${h * 9}%` }} />
            ))}
          </span>
        </span>
        <span className="head" style={{ left: "47%" }} />
      </div>
    ),
  },
  {
    icon: AudioLines,
    name: "Cut on the beat",
    line: "The whole sequence retimes so every cut lands on the track’s grid. Punch-ins included.",
    mock: (
      <div className="mock-tl">
        {[8, 20, 32, 44, 56, 68, 80, 92].map((left) => (
          <span key={left} className="tick" style={{ left: `${left}%` }} />
        ))}
        <span className="seg" style={{ left: "0%", width: "19%" }} />
        <span className="seg" style={{ left: "20%", width: "11%" }} />
        <span className="seg" style={{ left: "32%", width: "23%" }} />
        <span className="seg" style={{ left: "56%", width: "23%" }} />
        <span className="seg" style={{ left: "80%", width: "20%" }} />
        <span className="head" style={{ left: "68%" }} />
      </div>
    ),
  },
  {
    icon: Highlighter,
    name: "Split scenes",
    line: "Hard cuts get found frame by frame, so one long clip becomes liftable shots.",
    mock: (
      <div className="mock-tl">
        <span className="seg" style={{ left: "0%", width: "27%" }} />
        <span className="seg" style={{ left: "28%", width: "16%" }} />
        <span className="seg" style={{ left: "45%", width: "33%" }} />
        <span className="seg" style={{ left: "79%", width: "21%" }} />
        {[27.5, 44.5, 78.5].map((left) => (
          <span key={left} className="head" style={{ left: `${left}%` }} />
        ))}
      </div>
    ),
  },
  {
    icon: WandSparkles,
    name: "Highlight reel",
    line: "Every clip gets scored by its audio. The loudest moments survive a 30-second cut.",
    mock: (
      <div className="mock-tl">
        <span className="seg opacity-40" style={{ left: "0%", width: "18%" }} />
        <span className="seg" style={{ left: "19%", width: "34%" }}>
          <span className="wave">
            {[10, 8, 9, 10, 9, 8, 10, 9, 10, 8, 9, 10, 9, 8, 10, 9].map((h, i) => (
              <i key={i} style={{ height: `${h * 9}%` }} />
            ))}
          </span>
        </span>
        <span className="seg opacity-40" style={{ left: "54%", width: "14%" }} />
        <span className="seg" style={{ left: "69%", width: "31%" }}>
          <span className="wave">
            {[9, 10, 8, 10, 9, 10, 8, 9, 10, 8, 10, 9, 10, 8, 9, 10].map((h, i) => (
              <i key={i} style={{ height: `${h * 9}%` }} />
            ))}
          </span>
        </span>
        <span className="head" style={{ left: "19%" }} />
      </div>
    ),
  },
  {
    icon: AudioLines,
    name: "Duck the music",
    line: "The bed steps down under your voice, in the preview and in the export.",
    mock: (
      <div className="mock-tl">
        <span className="seg" style={{ left: "0%", width: "100%" }}>
          <span className="ramp" />
        </span>
        <span className="head" style={{ left: "33%" }} />
      </div>
    ),
  },
];

const CHAT_EXCHANGE: { role: "user" | "cue"; text: string; chips?: string[] }[] = [
  { role: "user", text: "remove the silence" },
  { role: "cue", text: "Analysing the clips’ audio locally and lifting the dead air out of the cut. One undoable batch." },
  { role: "cue", text: "", chips: ["Removed 8.3s of silence", "3 cuts"] },
  { role: "user", text: "cut on the beat" },
  { role: "cue", text: "Reading the beat grid of song.mp3 — 124 BPM." },
  { role: "cue", text: "", chips: ["Synced 6 cuts to 47 beats", "Punch-ins added"] },
];

const RECIPE = [
  { label: "cuts", value: "whip → zoom → dissolve, 0.2–0.4s" },
  { label: "captions", value: "bold centred, zoom-in, every line" },
  { label: "grade", value: "contrast +0.35 · saturation +0.2 · vignette 0.4" },
  { label: "music", value: "whoosh on every cut, 0.8" },
];

export default function Landing() {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // The bar starts transparent over the hero and takes on a solid panel plus a
  // hairline once the page moves. No glass, no shadow.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // One restrained reveal per element, once it enters the viewport.
  useEffect(() => {
    const elements = Array.from(document.querySelectorAll<HTMLElement>(".reveal"));
    if (!("IntersectionObserver" in window)) {
      elements.forEach((el) => el.classList.add("reveal-in"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            (entry.target as HTMLElement).classList.add("reveal-in");
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.08 },
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <div className="land-root relative min-h-screen overflow-x-clip bg-app text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-ink focus:px-3 focus:py-2 focus:text-onactive"
      >
        Skip to content
      </a>

      {/* nav — transparent over the hero, a solid panel with a hairline once the page moves */}
      <header
        className={`sticky top-0 z-40 border-b transition-colors duration-200 ${
          scrolled ? "border-line bg-panel" : "border-transparent bg-transparent"
        }`}
      >
        <div className="land-wrap flex h-16 items-center gap-6">
          <Link href="/" className="focus-ring flex items-center gap-2.5" aria-label="Cue home">
            <Mark />
            <span className="text-[18px] font-bold tracking-[-0.03em]">cue</span>
          </Link>
          <nav className="ml-2 hidden items-center gap-7 text-[13.5px] font-medium text-secondary md:flex" aria-label="Page">
            <a href="#auto-edits" className="land-link focus-ring hover:text-ink">Auto edits</a>
            <a href="#assistant" className="land-link focus-ring hover:text-ink">Assistant</a>
            <a href="#styles" className="land-link focus-ring hover:text-ink">Styles</a>
            <a href="#local" className="land-link focus-ring hover:text-ink">Privacy</a>
          </nav>
          <div className="ml-auto flex items-center gap-4">
            <Link href="/templates" className="land-link focus-ring hidden text-[13.5px] font-medium text-secondary hover:text-ink sm:block">
              Templates
            </Link>
            <a
              href="https://github.com/emminence-00/cue"
              className="land-link focus-ring hidden text-[13.5px] font-medium text-secondary hover:text-ink lg:block"
              rel="noopener noreferrer"
            >
              Source
            </a>
            <button
              type="button"
              className="focus-ring inline-flex h-9 items-center rounded-[8px] border border-line px-3 text-[12.5px] font-medium text-secondary transition-colors hover:border-[#4a4a4a] hover:text-ink md:hidden"
              aria-expanded={menuOpen}
              aria-controls="sections-menu"
              onClick={() => setMenuOpen((open) => !open)}
            >
              Sections
            </button>
            <Link
              href="/editor"
              className="btn-hero-primary focus-ring hidden h-9 items-center gap-1.5 px-4 text-[13px] font-semibold sm:inline-flex"
            >
              Open the editor <ArrowRight size={12} />
            </Link>
          </div>
        </div>
        {menuOpen ? (
          <div id="sections-menu" className="border-t border-line bg-panel md:hidden">
            <div className="land-wrap flex flex-col py-3 text-[13.5px]">
              {[
                { label: "Open the editor", href: "/editor" },
                { label: "Auto edits", href: "#auto-edits" },
                { label: "Assistant", href: "#assistant" },
                { label: "Styles", href: "#styles" },
                { label: "Privacy", href: "#local" },
                { label: "Templates", href: "/templates" },
                { label: "Quick editor", href: "/quick" },
                { label: "Source on GitHub", href: "https://github.com/emminence-00/cue" },
              ].map((item) => (
                <a
                  key={item.label}
                  href={item.href}
                  className="focus-ring py-2.5 text-secondary hover:text-ink"
                  onClick={() => setMenuOpen(false)}
                  {...(item.href.startsWith("http") ? { rel: "noopener noreferrer" } : {})}
                >
                  {item.label}
                </a>
              ))}
            </div>
          </div>
        ) : null}
      </header>

      <main id="main" className="relative z-10">
        {/* hero — one screen: copy left, the real editor right, the waveform
            lane under the copy like an audio track above the timeline */}
        <section className="land-hero" aria-labelledby="hero-title">
          <Playhead />
          <div className="hero-wrap hero-split">
            <div className="hero-copy">
              <p className="land-enter inline-flex items-center gap-2 rounded-[4px] border border-line bg-panel px-3 py-1.5 font-mono text-[10.5px] text-secondary">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-white" />
                Browser video editor · nothing uploaded
              </p>
              <h1
                id="hero-title"
                className="land-enter-2 mt-6 text-[clamp(38px,4.2vw,58px)] font-bold leading-[1.04] tracking-[-0.03em]"
              >
                Say the edit.{" "}
                <span className="text-secondary">Watch the timeline move.</span>
              </h1>
              <p className="land-enter-3 mt-5 max-w-[46ch] text-[16px] leading-relaxed text-secondary md:text-[17px]">
                Type it in plain language and Cue rebuilds the timeline: silence lifted, cuts landed
                on the beat, scenes split, one MP4 out. All in this tab. Your footage never leaves
                the device.
              </p>
              <div className="land-enter-3 mt-7 flex flex-wrap items-center gap-3">
                <Link
                  href="/editor"
                  className="btn-hero-primary focus-ring inline-flex h-11 items-center gap-2 px-5 text-[14px] font-semibold"
                >
                  Open the editor <ArrowRight size={14} />
                </Link>
                <a
                  href="#auto-edits"
                  className="btn-hero-ghost focus-ring inline-flex h-11 items-center gap-2 px-5 text-[14px] font-semibold"
                >
                  See the auto edits
                </a>
              </div>
              <p className="land-enter-3 mt-5 font-mono text-[10.5px] text-mute">
                No account · no upload · works offline · MP4 H.264 out
              </p>
              <WaveLane />
            </div>
            <div className="hero-frame land-enter-3">
              <AppFrame />
            </div>
          </div>
        </section>

        {/* the auto edits */}
        <section id="auto-edits" className="land-section border-t border-line" aria-labelledby="auto-title">
          <div className="land-wrap">
            <p className="eyebrow"><span className="eyebrow__n">01</span>Auto edits</p>
            <h2 id="auto-title" className="reveal mt-3 max-w-[24ch] text-balance text-[clamp(32px,4.4vw,54px)] font-bold leading-[1.08] tracking-[-0.02em]">
              Five edits you used to do by hand
            </h2>
            <p className="mt-5 max-w-[58ch] text-[16px] leading-relaxed text-secondary">
              Each one analyses the real audio and frames in your browser, then lands as a single
              undoable step. They work with no API key.
            </p>
            <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {AUTO_EDITS.map((edit) => (
                <li
                  key={edit.name}
                  className="land-card reveal p-6"
                  style={{ "--reveal-delay": `${AUTO_EDITS.indexOf(edit) * 70}ms` } as CSSProperties}
                >
                  <edit.icon size={16} strokeWidth={1.8} className="text-ink" aria-hidden />
                  <h3 className="mt-3 text-[16px] font-semibold">{edit.name}</h3>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-secondary">{edit.line}</p>
                  <div className="mt-4">{edit.mock}</div>
                </li>
              ))}
              <li className="land-card flex flex-col justify-between border border-line bg-surface p-5">
                <div>
                  <h3 className="text-[16px] font-semibold">Everything else too</h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-secondary">
                    Chroma key, shape masks, grades, transitions, speed ramps, freeze frames,
                    reframing, stabilisation — all typed commands, all undoable.
                  </p>
                </div>
                <Link
                  href="/editor"
                  className="focus-ring mt-4 inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink"
                >
                  <span className="land-link">Try them on a clip</span> <ArrowRight size={12} />
                </Link>
              </li>
            </ul>
          </div>
        </section>

        {/* assistant */}
        <section id="assistant" className="land-section border-t border-line" aria-labelledby="assistant-title">
          <div className="land-wrap grid items-center gap-12 lg:grid-cols-2">
            <div>
              <p className="eyebrow"><span className="eyebrow__n">02</span>Assistant</p>
              <h2 id="assistant-title" className="reveal mt-3 text-balance text-[clamp(32px,4.4vw,54px)] font-bold leading-[1.08] tracking-[-0.02em]">
                It edits the timeline, not the conversation
              </h2>
              <p className="mt-4 max-w-[52ch] text-[14px] leading-relaxed text-secondary">
                Every reply is a batch of typed commands against your real clips — verified before
                anything moves, applied as one undo step. The local planner understands the same
                language with no API key at all.
              </p>
              <ul className="mt-7 space-y-3 text-[15px] text-secondary">
                {[
                  "“remove the silence” — padded cuts, one batch",
                  "“cut on the beat” — retimed to the track’s grid",
                  "“make it a banger” — transitions, punch-ins, whooshes",
                  "“grade everything” — fans out across every clip",
                ].map((line) => (
                  <li key={line} className="flex items-start gap-2.5">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-white" aria-hidden />
                    <span className="font-mono text-[13.5px]">{line}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mock rounded-[18px] p-5" aria-hidden>
              <p className="mb-3 text-[9px] font-semibold tracking-[0.08em] text-secondary">ASSISTANT</p>
              <div className="space-y-2.5">
                {CHAT_EXCHANGE.map((row, i) =>
                  row.role === "user" ? (
                    <div key={i} className="mock-chat-row">
                      <span className="mock-bubble user">{row.text}</span>
                    </div>
                  ) : (
                    <div key={i} className="mock-chat-row">
                      {row.text && <span className="mock-bubble">{row.text}</span>}
                      {row.chips && (
                        <span className="flex flex-wrap gap-1">
                          {row.chips.map((chip) => (
                            <span key={chip} className="mock-chip">
                              {chip}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  ),
                )}
              </div>
              <div className="mt-4 flex items-center gap-2 border border-line bg-app px-2 py-1.5 text-mute">
                <Sparkles size={10} />
                <span className="text-[10px]">Describe a style or ask for an edit…</span>
              </div>
            </div>
          </div>
        </section>

        {/* styles + brief */}
        <section id="styles" className="land-section border-t border-line" aria-labelledby="style-title">
          <div className="land-wrap grid gap-4 lg:grid-cols-2">
            <div className="land-card reveal p-7 md:p-9">
              <p className="eyebrow"><span className="eyebrow__n">03</span>Styles</p>
              <h2 id="style-title" className="mt-3 text-[clamp(28px,3.4vw,44px)] font-bold leading-[1.1] tracking-[-0.015em]">
                Paste a style, get the recipe
              </h2>
              <p className="mt-4 max-w-[48ch] text-[15px] leading-relaxed text-secondary">
                Named editing grammars — and anything you invent — decode into real cuts, captions
                and grade values on your footage.
              </p>
              <div className="mt-6" aria-hidden>
                <span className="mock-bubble user !max-w-full inline-block">
                  create a beluga discord edit
                </span>
                <div className="mt-3 border border-line bg-app">
                  {RECIPE.map((row) => (
                    <div key={row.label} className="flex gap-3 border-b border-line px-3 py-2 last:border-b-0">
                      <span className="w-16 shrink-0 font-mono text-[9px] uppercase tracking-wide text-mute">
                        {row.label}
                      </span>
                      <span className="font-mono text-[10px] text-secondary">{row.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="land-card reveal p-7 md:p-9">
              <p className="eyebrow"><span className="eyebrow__n">04</span>Brief</p>
              <h3 className="mt-3 text-[clamp(28px,3.4vw,44px)] font-bold leading-[1.1] tracking-[-0.015em]">
                Give it a topic. Get a cut.
              </h3>
              <p className="mt-4 max-w-[48ch] text-[15px] leading-relaxed text-secondary">
                “Make a two-minute video on kyoto in spring.” Cue plans the beats, pulls freely
                licensed media for each one, adds motion, captions and music — one undoable cut.
              </p>
              <div className="mt-6 space-y-2" aria-hidden>
                {[
                  { t: "0:00", label: "Beat 1 · Title card" },
                  { t: "0:12", label: "Beat 2 · Licensed still + Ken Burns" },
                  { t: "0:31", label: "Beat 3 · Caption quote" },
                  { t: "1:24", label: "Beat 5 · Closing card" },
                ].map((row) => (
                  <div key={row.t} className="flex items-center gap-3 border border-line bg-app px-3 py-2">
                    <span className="font-mono text-[9px] text-mute">{row.t}</span>
                    <span className="text-[11px] text-secondary">{row.label}</span>
                    <span className="ml-auto h-1 w-10 rounded-full bg-line" aria-hidden>
                      <span className="block h-full w-2/3 rounded-full bg-white" />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* privacy — the type moment */}
        <section id="local" className="land-section border-t border-line" aria-labelledby="local-title">
          <div className="land-wrap">
            <p className="eyebrow"><span className="eyebrow__n">05</span>Local first</p>
            <h2 id="local-title" className="reveal mt-4 max-w-[22ch] text-balance text-[clamp(38px,5.4vw,68px)] font-bold leading-[1.04] tracking-[-0.025em]">
              Your footage never leaves this browser.
            </h2>
            <div className="mt-10 grid gap-3 md:grid-cols-3">
              {[
                {
                  icon: Lock,
                  title: "Nothing to upload",
                  line: "The server routes never see a byte of your media. Import, cut, preview and export all happen on your machine.",
                },
                {
                  icon: Download,
                  title: "A real MP4 out",
                  line: "The render records through the browser and converts to H.264/AAC with FFmpeg.wasm — no queue, no watermark.",
                },
                {
                  icon: KeyRound,
                  title: "Keys are yours",
                  line: "Model calls are bring-your-own-key and optional. Without one, the deterministic local tools still cover the whole edit.",
                },
              ].map((card, index) => (
                <div
                  key={card.title}
                  className="land-card reveal p-7"
                  style={{ "--reveal-delay": `${index * 70}ms` } as CSSProperties}
                >
                  <card.icon size={16} strokeWidth={1.8} aria-hidden />
                  <h3 className="mt-3 text-[16px] font-semibold">{card.title}</h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-secondary">{card.line}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* close */}
        <section className="border-t border-line" aria-labelledby="close-title">
          <div className="land-wrap flex flex-col items-start gap-6 py-20 md:py-28">
            <h2 id="close-title" className="reveal max-w-[26ch] text-balance text-[clamp(32px,4.4vw,54px)] font-bold leading-[1.08] tracking-[-0.02em]">
              One tab. Your footage. The cut you described.
            </h2>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/editor"
                className="btn-hero-primary focus-ring inline-flex h-11 items-center gap-2 px-5 text-[14px] font-semibold"
              >
                Open the editor <ArrowRight size={14} />
              </Link>
              <Link
                href="/quick"
                className="btn-hero-ghost focus-ring inline-flex h-11 items-center gap-2 px-5 text-[14px] font-semibold"
              >
                Just cut, no assistant
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-line">
        <div className="land-wrap flex flex-col gap-4 py-8 md:flex-row md:items-center">
          <Link href="/" className="focus-ring flex items-center gap-2.5" aria-label="Cue home">
            <Mark size={18} />
            <span className="text-[14px] font-bold tracking-[-0.06em]">cue</span>
          </Link>
          <p className="font-mono text-[10px] text-mute">Local-first video editor · MP4 H.264/AAC · No account</p>
          <nav className="flex flex-wrap gap-5 text-[12px] text-secondary md:ml-auto" aria-label="Footer">
            <Link href="/editor" className="land-link focus-ring hover:text-ink">Editor</Link>
            <Link href="/quick" className="land-link focus-ring hover:text-ink">Quick editor</Link>
            <Link href="/templates" className="land-link focus-ring hover:text-ink">Templates</Link>
            <Link href="/settings" className="land-link focus-ring hover:text-ink">Settings</Link>
            <a href="https://github.com/emminence-00/cue" className="land-link focus-ring hover:text-ink" rel="noopener noreferrer">Source</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
