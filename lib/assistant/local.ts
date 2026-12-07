import { buildTimeline, clipMap, type QAspect } from "@/lib/quick";
import type { EditorCore } from "@/lib/editor/types";
import type { BlendMode, EffectType, KeyframeProperty, TransitionType } from "@/lib/editor/effects";
import type { MaskShape } from "@/lib/editor/cutout";
import { localAssetIntents, topicQueryFromText } from "./assets";
import { clampRuntime } from "@/lib/brief/plan";
import type {
  AssistantCommand,
  AssistantReply,
  CommandTarget,
  SafeFx,
  SafeGradePatch,
} from "./types";

/** Small offline fallback so the assistant is useful without an API key. */
function parseTime(raw: string): number {
  if (raw.includes(":")) {
    const [m, s] = raw.split(":").map(Number);
    return m * 60 + (s || 0);
  }
  return Number(raw) || 0;
}

function pickTarget(text: string, core: EditorCore): CommandTarget | null {
  if (/\b(selected|this clip|current clip|it)\b/.test(text)) return "selected";
  if (/\bfirst\b/.test(text)) return "first";
  if (/\blast\b/.test(text)) return "last";

  const numbered = text.match(/clip\s*#?(\d+)/);
  if (numbered) return Number(numbered[1]);

  const items = buildTimeline(core.segments, clipMap(core.clips));
  for (const item of items) {
    const base = item.clip.name.replace(/\.[^.]+$/, "").toLowerCase();
    if (base.length > 3 && text.includes(base)) return item.clip.name;
  }
  return null;
}

/** Recognise the FX language that the model prompt also supports. */
function parseFx(prompt: string): SafeFx | null {
  const text = prompt.toLowerCase();
  const patch: Record<string, unknown> = {};

  if (/\b(black and white|greyscale|grayscale|mono)\b/.test(text)) patch.filter = "mono";
  else if (/\b(warm|sunny)\b/.test(text)) patch.filter = "warm";
  else if (/\b(cool|blue tone|blue)\b/.test(text)) patch.filter = "cool";
  else if (/\b(cinematic|film look)\b/.test(text)) patch.filter = "film";
  else if (/\b(vibrant|punchy filter|punchy look)\b/.test(text)) patch.filter = "punch";
  else if (/\b(soft look|dreamy)\b/.test(text)) patch.filter = "soft";
  else if (/\b(original|no filter|remove filter)\b/.test(text)) patch.filter = "none";

  if (/\b(half speed|slow motion|slow down)\b/.test(text)) patch.speed = 0.5;
  else if (/\b(double speed|twice as fast|speed up)\b/.test(text)) patch.speed = 2;
  else {
    const speed = text.match(/speed\s+(?:to\s+)?(\d+(?:\.\d+)?)\s*×?\s*(?:speed)?/);
    if (speed) patch.speed = Number(speed[1]);
  }

  const volume = text.match(/volume\s+(?:to\s+)?(\d+(?:\.\d+)?)\s*(?:%|percent)/);
  if (volume) patch.volume = Number(volume[1]) / 100;

  const fadeIn = text.match(/fade in\s+(?:by\s+)?(\d+(?:\.\d+)?)/);
  if (fadeIn) patch.fadeIn = Number(fadeIn[1]);
  const fadeOut = text.match(/fade out\s+(?:by\s+)?(\d+(?:\.\d+)?)/);
  if (fadeOut) patch.fadeOut = Number(fadeOut[1]);

  return Object.keys(patch).length > 0 ? (patch as SafeFx) : null;
}

/**
 * Split one compound request into clauses — "add a title 'X' and a caption 'Y'
 * then make it cinematic" — without breaking quoted text apart: text inside
 * quotes never starts a new clause.
 */
function splitClauses(prompt: string): string[] {
  const clauses: string[] = [];
  let current = "";
  let quote: string | null = null;
  const flush = () => {
    if (current.trim()) clauses.push(current.trim());
    current = "";
  };
  for (let i = 0; i < prompt.length; i++) {
    const ch = prompt[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "“" || ch === "\u2018") {
      quote = ch === "“" ? "”" : ch === "\u2018" ? "\u2019" : ch;
      current += ch;
      continue;
    }
    // Clause boundaries spoken in an AI prompt: "…and X", "…then X", "…also X",
    // "…plus X", "…; X". Quoted text is already skipped, so a title that
    // contains "and" stays intact.
    if (
      /^,?\s+$/.test(current.slice(-1) + " ") ||
      /[\s,;.]$/.test(prompt.slice(0, i).slice(-1)) ||
      /\s$/.test(current)
    ) {
      const rest = prompt.slice(i);
      const m = /^(and then|then|also|and|plus|,|;)\s+(?=[\s\S])/.exec(rest);
      if (m && current.trim()) {
        flush();
        i += m[0].length - 1;
        continue;
      }
    }
    current += ch;
  }
  flush();
  return clauses.length ? clauses : [prompt];
}

/** Recognise "add text/title/caption at 1 for 2 seconds".
 *
 * `allowBareNoun` is only used for clause splits of a compound request:
 * "add a title 'X' and a caption 'Y'" — the second clause is just
 * "a caption 'Y'", and a bare noun must not make "delete the caption" match,
 * so the full-prompt form always demands an explicit verb. */
function parseElement(prompt: string, playhead: number, allowBareNoun = false): AssistantCommand | null {
  // "add a bold title X" / "add a huge caption Y" — up to three style words may
  // sit between the article and the noun, so the noun itself still matches.
  const kind = prompt.match(/\b(add|create|put)\s+(?:a\s+|an\s+)?(?:[\w-]+\s+){0,3}?(text|title|caption|sticker)\b/i);
  const bare = allowBareNoun ? /^\s*(?:a|an|the)\s+(text|title|caption|sticker)\b/i.exec(prompt) : null;
  if (!kind && !bare) return null;

  const kindMap: Record<string, "text" | "caption" | "sticker"> = {
    text: "text",
    title: "text",
    caption: "caption",
    sticker: "sticker",
  };
  const quoted = prompt.match(/[“"'“]([^”"'”]{1,120})[”"'”]/);
  const afterKind = prompt.match(
    /(?:text|title|caption|sticker)\s+(?:that says\s+|saying\s+|reads\s+)?([^,]+?)(?=\s+(?:at|@)\s+|\s+for\s+|$)/i,
  );
  const rawLabel = ((quoted?.[1] ?? afterKind?.[1] ?? kind?.[2] ?? bare?.[1] ?? "Text") as string).trim().slice(0, 80) || "Text";
  // "add a bold big title X" — the label is X, not "bold big title X".
  const label = rawLabel
    .replace(/^\s*(?:a|an|the)\s+/i, "")
    .replace(/^(?:bold|big|huge|epic|animated|animated|white|black|purple|red|blue|green|yellow|small|low|low.?key|subtle|big)\s+/i, "")
    .trim() || rawLabel;
  const at = prompt.match(/(?:at|@)\s+([\d:.]+)/i);
  const duration = prompt.match(/for\s+([\d:.]+)\s*(?:s|sec|seconds)?/i);
  const elementKind = kindMap[((kind?.[2] ?? bare?.[1] ?? "text") as string).toLowerCase()] ?? "text";
  // Sensible places on the frame: titles sit high, captions sit in the lower
  // third, everything else stays centred. Animate only when asked.
  const defaultY = elementKind === "caption" ? 0.82 : elementKind === "text" ? 0.16 : 0.5;
  const animated = /\b(animate|animation|fade|slide|zoom)\b/i.test(prompt);
  const animation = /\bslide\b/i.test(prompt) ? "slide" : /\bzoom\b/i.test(prompt) ? "zoom" : "fade";

  return {
    type: "addElement",
    element: {
      kind: elementKind,
      label,
      text: label,
      start: at ? parseTime(at[1]) : playhead,
      duration: duration ? Math.max(0.1, parseTime(duration[1])) : 2,
      x: 0.5,
      y: defaultY,
      ...(animated ? { animation } : {}),
    },
  };
}

export function planLocally(prompt: string, core: EditorCore): AssistantReply {
  const text = prompt.toLowerCase().trim();
  const items = buildTimeline(core.segments, clipMap(core.clips));
  const target = pickTarget(text, core);
  const commands: AssistantCommand[] = [];

  // Speech generation happens in the Voice panel, not in the typed command vocabulary.
  if (
    /\b(tts|text.to.speech|voice.?over|generate (?:a |an )?(?:speech|voice|audio)|read (?:this|it) aloud|synth(?:esize|hetic) (?:a )?voice|auto.?caption|synced captions)\b/.test(
      text,
    )
  ) {
    return {
      message:
        "Open the Voice tool in the left rail. It can write a script, generate speech with ElevenLabs, OpenAI, Gemini, or a browser voice, and add editable timed captions as a real audio clip.",
      commands: [],
    };
  }

  // Finishing requests name stock-ish nouns ("transition", "mask", "glow")
  // but are local edits, not searches. Keep them away from the Find planner.
  // A social link in the request is an import: "import this tiktok <url>",
  // "add this youtube short <url>". Style-copy requests are answered earlier
  // by the reference studio, so reaching the planner with a link means import.
  const link = prompt.match(/https?:\/\/[^\s)]+/i)?.[0];
  const linkPlatform = link
    ? /(?:^|\/\/|\.)(?:www\.|m\.|vm\.)?(?:youtube\.com|youtu\.be)/i.test(link)
      ? "YouTube"
      : /(?:^|\/\/|\.)(?:www\.|m\.|vm\.)?tiktok\.com/i.test(link)
        ? "TikTok"
        : null
    : null;
  if (link && linkPlatform) {
    // "copy the style of <link>" is the reference studio's job, not an import.
    if (/\b(copy|recreate|remake|like this|same as|style|vibe|aesthetic)\b/i.test(text)) {
      // fall through to the planners below
    } else {
    const at = prompt.match(/(?:at|@)\s+([\d:.]+)/i);
    const parsedAt = at ? parseTime(at[1]) : null;
    return {
      message: `Importing the ${linkPlatform} clip as local media, then sampling a still every 10 seconds so the shot sheet knows what it shows.`,
      plan: [
        `Resolve the ${linkPlatform} link and download it through Cue's proxy`,
        `Decode it into an ordinary local clip on the main sequence`,
        "Sample stills, find the post's cuts, describe the frames when a vision key is set",
      ],
      commands: [
        {
          type: "importClip",
          url: link,
          ...(parsedAt && parsedAt > 0 ? { at: parsedAt } : {}),
        },
      ],
    };
    }
  }
  const localFeature =
    /\b(green screen|chroma.?key|transparent background|remove (?:the )?background|cutout|(?:circle|rectangle|rectangular|square|split|filmstrip|star)\s+mask|transition|crossfade|dissolve|whip(?:\s+pan)?|light leak|keyframe|animate|animation|freeze|reverse|backwards|speed ramp|reframe|stabilis|steady|remove shake|blend mode|denoise|noise reduction|clean up (?:the )?audio|normali[sz]e (?:the )?audio|loudness|marker|bookmark|glitch|glow|bloom|motion blur|lens flare|vignette|warmer|cooler|more contrast|brighter|darker|saturated|desaturate|freeze frame|hold (?:this )?frame|counter|count(?:s|ing|down|ed)?\b|\btally\b|\bodometer\b)\b/.test(text) ||
    /(?:remove|delete|cut|clip|lift|take)\s+(?:out\s+)?(?:the\s+)?(?:(?:section|part|range|segment|middle)\s+)?(?:out\s+)?(?:from|between)\s+[\d:.]+\s*(?:s|sec|seconds)?\s*(?:to|and|through|-|–)\s*[\d:.]+/.test(text);

  // No API key: still understand "find me stock footage of X" and let the
  // browser search, download and place the best openly-licensed match.
  const assetIntent = localFeature ? null : localAssetIntents(prompt)[0];

  /**
   * "Make a 5 minute video on Malala" is a whole-cut request, not a single
   * asset placement. Hand it to the Brief pipeline, which plans beats and
   * assembles the whole thing — one asset can never fill a runtime.
   */
  const runtimeRequest = text.match(
    /\b(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/,
  );
  const wantsWholeCut =
    Boolean(assetIntent) &&
    (Boolean(runtimeRequest) ||
      /\b(video|film|movie|documentary|doc|essay|montage|reel|edit)\b/.test(text)) &&
    /\b(make|create|build|generate|produce|shoot|assemble|write|design|storyboard|on|about)\b/.test(text);
  if (wantsWholeCut) {
    const raw = Number(runtimeRequest?.[1] ?? 60);
    const unit = runtimeRequest?.[2] ?? "s";
    const runtime = clampRuntime(
      runtimeRequest ? (unit.startsWith("h") ? raw * 3600 : unit.startsWith("m") ? raw * 60 : raw) : 60,
    );
    const topic = topicQueryFromText(prompt);
    if (!topic) {
      return {
        message: "Tell me the topic — for example “make a 2 minute video on kyoto in spring”.",
        commands: [],
      };
    }
    const music = /\b(music|song|track|soundtrack|beat)\b/.test(text);
    const label =
      runtime % 60 === 0 ? `${runtime / 60}-minute` : `${runtime}-second`;
    return {
      message: `Building a ${label} cut on “${topic}” — beats, freely licensed stills, motion, captions${music ? " and music" : ""}. It lands as one undoable step.`,
      plan: [
        `Plan beats for ${topic} (${label})`,
        "Pull a freely licensed still per beat",
        "Ken Burns motion, dissolves and captions",
      ],
      commands: [{ type: "buildBrief", topic, runtime, music }],
    };
  }

  // "Make it a banger / hype / slap" — the offline finishing pass: transitions
  // on every cut, a punch-in on every clip, and a whoosh at each boundary.
  const wantsBanger = /\b(banger|hype(?:d| it up| short| edit)?|slap|smash|viral|punch(?:y|ed)? it up|energy)\b/.test(text);
  if (wantsBanger && !localFeature && !assetIntent) {
    const banger: AssistantCommand[] = [];
    items.forEach((item, index) => {
      if (index > 0) {
        banger.push({
          type: "transition",
          kind: index % 2 === 0 ? "zoom" : "whip",
          target: item.index + 1,
          duration: 0.3,
        });
      }
      banger.push({
        type: "keyframe",
        target: item.index + 1,
        property: "scale",
        time: item.start,
        value: 1,
        interpolation: "easeOut",
      });
      banger.push({
        type: "keyframe",
        target: item.index + 1,
        property: "scale",
        time: item.start + Math.min(0.4, item.duration / 2),
        value: 1.14,
        interpolation: "easeOut",
      });
    });
    if (items.length > 1) {
      banger.push({ type: "useAsset", asset: "", query: "whoosh transition", kind: "audio", placement: "audio", at: items[1].start, volume: 0.8 });
    }
    if (banger.length === 0) {
      return {
        message: "Add at least two clips and I'll punch the whole cut up.",
        commands: [],
      };
    }
    return {
      message:
        items.length > 1
          ? `Punched up ${items.length} clips — alternating zoom and whip transitions, a punch-in on each, and a whoosh on the first cut. Ask for the whoosh on every cut and I'll keep going.`
          : "Punched up the clip with a transition and a punch-in.",
      plan: [
        "Transition on every cut boundary (zoom/whip, alternating)",
        "Punch-in scale keyframes at each clip start",
        "Whoosh sound effect on the first cut",
      ],
      commands: banger,
    };
  }

  // ---- Sound effects from the CC0 free-sfx-library. Every phrase names a
  // concrete sound ("add a whoosh on the cut", "put a riser before the drop",
  // "applause at the end"), so it becomes one useAsset on an audio lane with
  // the library's own query words. Platform sounds are never in this list:
  // they are discovery-only, and this is the importable path. It sits before
  // the beat/auto-edit branches so "sound effect on the beat" stays an effect
  // rather than a beat sync.
  const SOUND_NOUN = /\b(?:sound|sounds|sfx|audio|noise)\b/;
  /** A clause that asks for a sound at all: a sound noun, or an imperative. */
  const CLAUSE_ASKS = /\b(?:sound|sounds|sfx|audio|noise|effects?)\b|\b(?:add|put|place|layer|lay|insert|drop\s+in|slap)\b/;
  /**
   * [phrase, library query, guard]. A missing guard means the words are
   * unambiguous in an edit — "applause at the end" needs no verb to be clear.
   */
  const sfxRules: [RegExp, string, RegExp?][] = [
    [/\bwhoosh\b|\bswoosh\b|\bwoosh\b|\bswish\b/, "whoosh transition"],
    [/\bbass drop\b|\bsub drop\b/, "bass drop"],
    [/\briser\b|\bbuild[\s-]?up\b|\brising\b|\btension\b/, "riser"],
    [/\bvinyl scratch\b|\b(?:record|scratch(?:ed)?)\s+(?:sound|noise|effect)\b/, "vinyl scratch"],
    [/\bcamera shutter\b|\bshutter\b/, "camera shutter click"],
    [/\bapplause\b|\bcrowd\b|\bcheer(?:ing)?\b|\bclapping\b|\baudience\b/, "applause crowd"],
    [/\bambien(?:ce|t)\b|\broom tone\b|\bscene bed\b/, "ambience"],
    [/\bfoley\b/, "foley"],
    [/\bimpact\b|\bboom\b|\bcrash\b|\bslam\b|\bthud\b/, "impact", CLAUSE_ASKS],
    [/\bhits?\b/, "impact", CLAUSE_ASKS],
    [/\bswipe\b|\bsweep\b/, "swipe", CLAUSE_ASKS],
    [/\bglitch(?:y)?\b/, "glitch sound", SOUND_NOUN],
    [/\bpop\b|\bbubble\b/, "pop", CLAUSE_ASKS],
    [/\bclick\b|\btap\b|\bbutton\b|\bbeep\b|\bblip\b/, "ui click", CLAUSE_ASKS],
    [/\bui\b|\binterface\b|\b(?:app|ui|product) demo\b/, "ui", CLAUSE_ASKS],
    [/\bcoin\b|\bmoney\b/, "coin", CLAUSE_ASKS],
    [/\b(?:pickup|power[\s-]?up|1[\s-]?up|charge[\s-]?up|collect(?:ed|ion))\b/, "powerup", CLAUSE_ASKS],
    [/\bfootsteps?\b|\bwalking\b|\bsteps\b/, "footstep", CLAUSE_ASKS],
    [/\bdoors?\b|\bdoorbell\b/, "door", CLAUSE_ASKS],
    [/\bdice\b|\bshuffle\b/, "dice", CLAUSE_ASKS],
    [/\bnotification\b|\balert\b|\bchime\b|\bding\b/, "notification", CLAUSE_ASKS],
    [/\berror\b|\bfail(?:ure|ed)?\b|\bbuzz\b/, "error", CLAUSE_ASKS],
    [/\bsuccess\b|\bconfirm(?:ed|ation)?\b|\bcomplete\b/, "success", CLAUSE_ASKS],
    [/\b(?:sound|sounds|sfx|audio|noise|effects?)\b[^.?!]*\b(?:on|to)\s+the\s+beat\b|\bbeat hit\b/, "impact"],
  ];
  const mentionsSound = sfxRules.some(([pattern]) => pattern.test(text));
  const wantsOtherMedia = /\b(music|song|track|footage|video|photo|image|picture|b-?roll|sticker|clips?)\b/.test(text);
  const countsUp =
    (/\bcount(?:s|ing|er|down|ed)?\b|\btally\b|\bodometer\b/i.test(text) &&
      /(-?[\d.,]+)\s*(?:to|until|→|--)\s*(-?[\d.,]+)|\bup to\s+[\d.,]+|\bcountdown\b[^.?!]*\bfrom\s+[\d.,]+/.test(text));
  if (mentionsSound || CLAUSE_ASKS.test(text)) {
    const timelineEnd = items.length
      ? items[items.length - 1].start + items[items.length - 1].duration
      : null;
    const firstCut = items.length > 1 ? items[1].start : null;
    const firstTextStart = core.elements.find(
      (element) => element.kind === "text" || element.kind === "caption",
    )?.start;
    const markerFor = (word: string) =>
      core.markers.find((marker) => marker.label.toLowerCase().includes(word))?.time;

    const sfxCommands: AssistantCommand[] = [];
    for (const clause of splitClauses(prompt)) {
      // A quoted or "called Pop" label is text, not a sound name.
      const bare = clause
        .replace(/["“'‘]([^"”'’]{1,80})["”'’]/g, " ")
        .replace(/\b(?:called|named|labelled|labeled|label)\s+([\w\s-]{1,40})/gi, " ")
        .toLowerCase();
      const rule = sfxRules.find(
        ([pattern, , guard]) => (!guard || guard.test(bare)) && pattern.test(bare),
      );
      if (!rule) continue;

      const stated = bare.match(/\bat\s+(\d+(?:\.\d+)?|\d+:\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)?\b/);
      // Landmarks a phrase implies: the end, the title's entrance, a cut
      // boundary, or a marker the user named ("before the drop").
      const landmark = (() => {
        if (/\b(?:at|in)\s+the\s+end\b|\bfinale\b/.test(bare)) return timelineEnd ?? core.playhead;
        if (/\b(?:when|as|with)\s+(?:the\s+)?(?:title|caption|text)\b/.test(bare)) {
          return firstTextStart ?? core.playhead;
        }
        if (/\bon\s+(?:the\s+)?cut\b/.test(bare)) return firstCut ?? core.playhead;
        const named = bare.match(/\b(?:before|on|at)\s+(?:the\s+)?([a-z]{3,})/);
        return named ? markerFor(named[1]) : undefined;
      })();
      const at = stated ? parseTime(stated[1]) : landmark ?? core.playhead;
      const volumeMatch = bare.match(/\b(?:at|with)\s+(\d+(?:\.\d+)?)\s*(%|percent)?\s*volume\b/);
      const volume = volumeMatch
        ? (() => {
            const raw = Number(volumeMatch[1]);
            return volumeMatch[2] || raw > 1 ? raw / 100 : raw;
          })()
        : undefined;
      const forMatch = bare.match(/\bfor\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/);
      sfxCommands.push({
        type: "useAsset",
        asset: "",
        query: rule[1],
        kind: "audio",
        placement: "audio",
        at,
        ...(forMatch ? { duration: Math.max(0.1, Number(forMatch[1])) } : {}),
        ...(volume !== undefined ? { volume } : {}),
      });
    }
    if (sfxCommands.length > 0 && !wantsOtherMedia && !countsUp) {
      const names = sfxCommands
        .map((command) => (command.type === "useAsset" ? command.query : ""))
        .filter(Boolean);
      return {
        message: `Searching the CC0 effects library for ${names.map((name) => `“${name}”`).join(" and ")} and placing it on an audio lane.`,
        plan: sfxCommands
          .map((command) =>
            command.type === "useAsset"
              ? `Search the CC0 effects library for “${command.query}” and place it at ${(command.at ?? core.playhead).toFixed(1)}s`
              : "",
          )
          .filter(Boolean),
        commands: sfxCommands,
      };
    }
  }

  // ---- Keyframe counter: an animated number, e.g. "count from 1 to 10 over
  // 5 seconds with a pop". The digits live in real keyframes, so the same
  // request works with no key at all.
  const countWords = /\bcount(?:s|ing|er|down|ed)?\b|\btally\b|\bodometer\b/i;
  const countRange = /(-?[\d.,]+)\s*(?:to|until|→|–|--)\s*(-?[\d.,]+)|\bup to\s+[\d.,]+|\bcountdown\b[^.?!]*\bfrom\s+[\d.,]+/;
  if (countWords.test(text) && countRange.test(text)) {
    // Only the clause that actually counts decides the numbers, so a compound
    // request ("add a title 'Score' and count from 1 to 10") keeps both parts.
    const countClause = splitClauses(prompt).find((clause) => countWords.test(clause)) ?? prompt;
    const clauseText = countClause.toLowerCase();
    const decimalsOf = (raw: string) => (raw.includes(".") ? raw.split(".")[1].replace(/[^\d]/g, "").length : 0);
    const between = /(-?[\d.,]+)\s*(?:to|until|→|–|--)\s*(-?[\d.,]+)/.exec(clauseText);
    const upTo = /\bup to\s+([\d.,]+)/.exec(clauseText);
    const countdown = /\bcountdown\b/.test(clauseText);
    const rawFrom = between ? between[1] : upTo ? (countdown ? upTo[1] : "0") : /(?:from)\s+(-?[\d.,]+)/.exec(clauseText)?.[1] ?? "10";
    const rawTo = between ? between[2] : upTo ? upTo[1] : countdown ? "0" : "100";
    const from = Number(rawFrom.replace(/,/g, "")) || 0;
    const to = Number(rawTo.replace(/,/g, "")) || 0;
    const said = /\b(\d+)\s*(?:dp|decimal places?|decimals?)\b/.exec(clauseText);
    const decimals = said
      ? Math.min(3, Number(said[1]))
      : Math.max(decimalsOf(rawFrom), decimalsOf(rawTo));
    const prefix = /\$|dollars?|usd\b/.test(clauseText)
      ? "$"
      : /£|gbp\b|pounds?\b/.test(clauseText)
        ? "£"
        : /€|eur\b|euros?\b/.test(clauseText)
          ? "€"
          : "";
    const suffix = /%|percent/.test(clauseText)
      ? "%"
      : /\bpoints?\b/.test(clauseText)
        ? " pts"
        : /\b(?:x|times|multiplier)\b/.test(clauseText)
          ? "x"
          : "";
    const effect =
      /\bslam|punch\b/.test(clauseText)
        ? "slam"
        : /\bglow|flash|shine\b/.test(clauseText)
          ? "glow"
          : /\bplain|no effect|without\b/.test(clauseText)
            ? "none"
            : "pop";
    // "at 2" / "starting at 2s" place the count on the timeline. "from 1 to 10"
    // is the count's range, so bare "from" only counts when it names a time.
    const at = /\b(?:at|starting at|start at)\s+(\d+(?:\.\d+)?|\d+:\d+(?:\.\d+)?)|\bfrom\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/.exec(clauseText);
    const start = at ? parseTime(at[1] ?? at[2] ?? "0") : core.playhead;
    const over = /(?:over|for|in|within|across)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/.exec(clauseText);
    const duration = over ? Math.max(0.5, Number(over[1])) : 3;
    const label =
      countClause.match(/["“']([^"”']{1,40})["”']/)?.[1]?.trim() ??
      countClause.match(/\b(?:called|labelled|labeled|named|says)\s+([\w\s-]{1,40})/i)?.[1]?.trim() ??
      "";
    commands.push({
      type: "counter",
      from,
      to,
      start,
      end: start + duration,
      effect,
      decimals,
      grouping: true,
      ...(prefix ? { prefix } : {}),
      ...(suffix ? { suffix } : {}),
      ...(label ? { label } : {}),
    });
    // The rest of the sentence still lands: "add a title 'Score' and count…"
    for (const clause of splitClauses(prompt)) {
      if (countWords.test(clause)) continue;
      const extra = parseElement(clause, core.playhead, true);
      if (extra) commands.push(extra);
    }
    return {
      message: `Counting ${from} to ${to}${suffix} over ${duration}s${label ? ` under “${label}”` : ""}${effect === "none" ? "" : ` with a ${effect} on each number`}.`,
      plan: [
        label ? `Add a text element reading “${label}”` : "Add a text element for the count",
        `Keyframe the counter from ${from} to ${to} across ${duration}s`,
        effect === "none" ? "No flourish — just the number" : `Add a ${effect} pulse on every step`,
      ],
      commands,
    };
  }

  // ---- Auto edit: browser-side analysis commands. These work with no key —
  // the browser decodes the audio and frames locally and lands one batch.
  const autoTarget = target;
  if (
    /\b(auto.?cut|remove|cut|delete|strip|take out|trim|get rid of|kill)\b[^.?!]*\b(silences?|silent|dead air|pauses?|gaps?|quiet (?:parts?|bits?|sections?|spots?)|dead space)\b/.test(
      text,
    )
  ) {
    return {
      message: "Analysing the clips' audio locally and lifting the dead air out of the cut. It lands as one undoable batch.",
      plan: ["Decode the audio of every clip", "Find the quiet spans", "Remove them with padding around speech"],
      commands: [{ type: "autoCut", ...(autoTarget ? { target: autoTarget } : {}) }],
    };
  }
  if (/\b(split|divide|separate|detect|find|mark)\b[^.?!]*\bscenes?\b/.test(text) || /\bscenes?\s+(detection|split|cuts?)\b/.test(text)) {
    return {
      message: "Sampling frames and splitting at the hard scene changes.",
      plan: ["Sample frames across the clip", "Score consecutive-frame differences", "Split at each hard cut"],
      commands: [{ type: "splitScenes", ...(autoTarget ? { target: autoTarget } : {}) }],
    };
  }
  if (
    /\bbeat.?(sync|synced|syncing)\b/.test(text) ||
    /\bon the beat\b/.test(text) ||
    /\b(cut|sync|align|snap|edit|place|montage)\b[^.?!]*\b(?:on|to|with|by)\b[^.?!]*\b(beats?|rhythm|music|song|track)\b/.test(text)
  ) {
    return {
      message: "Reading the beat grid and retiming the main sequence so every cut lands on a beat, with a punch-in on each clip.",
      plan: ["Detect the beat grid of the music", "Retime each clip to whole beats", "Add punch-ins and beat markers"],
      commands: [
        {
          type: "cutOnBeats",
          ...(autoTarget && (typeof autoTarget === "number" || typeof autoTarget === "string")
            ? { target: autoTarget }
            : {}),
        },
      ],
    };
  }
  if (/\b(highlights?|highlight reel|best (moments|parts|bits|sections|shots)|top (moments|clips)|sizzle|only the good)\b/.test(text)) {
    const runtimeMatch = text.match(/\b(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes)\b/);
    const raw = runtimeMatch ? Number(runtimeMatch[1]) : 30;
    const unit = runtimeMatch?.[2] ?? "s";
    const runtime = Math.max(5, Math.min(600, unit.startsWith("m") ? raw * 60 : raw));
    return {
      message: `Ranking the clips by loudness and keeping the best ${runtime}s, with quick transitions on the new cuts.`,
      plan: ["Score each clip's audio energy", "Keep the best moments up to the runtime", "Drop the rest and add transitions"],
      commands: [{ type: "highlights", runtime }],
    };
  }
  if (/\bduck(?:ing)?\b[^.?!]*\b(music|audio|track|song|bed)\b/.test(text) || /\b(lower|drop|turn down|quiet(?:en)?|soften)\b[^.?!]*\b(music|song|track|beat)\b/.test(text)) {
    return {
      message: "Ducking the music layers under the video's own audio.",
      plan: ["Find the music layers", "Set their ducking level"],
      commands: [{ type: "duckMusic" }],
    };
  }

  if (assetIntent) {
    const overlay = /\b(overlay|picture.in.picture|b-roll|broll|on (?:the )?frame|on top)\b/.test(text);
    const placement =
      assetIntent.kind === "audio" ? "audio" : overlay || assetIntent.kind !== "video" ? "overlay" : "timeline";
    const atMatch = text.match(/\bat\s+(\d+(?:\.\d+)?|\d+:\d+(?:\.\d+)?)\s*(?:s|sec|seconds)?\b(?!\s*(?:%|percent)?\s*volume\b)/);
    const forMatch = text.match(/\bfor\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/);
    const volumeMatch = text.match(/\b(?:at|with)\s+(\d+(?:\.\d+)?)\s*(%|percent)?\s*volume\b/);
    const volume = volumeMatch
      ? (() => {
          const raw = Number(volumeMatch[1]);
          return volumeMatch[2] || raw > 1 ? raw / 100 : raw;
        })()
      : undefined;
    const command: AssistantCommand = {
      type: "useAsset",
      asset: "",
      query: assetIntent.query,
      kind: assetIntent.kind,
      placement,
      ...(atMatch ? { at: parseTime(atMatch[1]) } : {}),
      ...(forMatch ? { duration: Math.max(0.1, Number(forMatch[1])) } : {}),
      ...(volume !== undefined ? { volume } : {}),
    };
    const where = placement === "timeline" ? "on the timeline" : placement === "audio" ? "on an audio lane" : "on the frame";
    // A "make a 5 minute video on X" request is a sequence ask; the offline
    // planner lays down the first asset and says so rather than pretending
    // the whole runtime is covered.
    const wantsRuntime = /\b\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/i.test(text);
    return {
      message: wantsRuntime
        ? `Searching free media for “${assetIntent.query}” and placing the first asset. Ask for the next beat and I'll keep laying them down.`
        : `Searching free media for “${assetIntent.query}” and placing the best match ${where}.`,
      plan: [
        `Search free providers for ${assetIntent.query}`,
        `Import the best ${assetIntent.kind} result locally`,
        wantsRuntime ? `Place it as the first beat, then ask for the next` : `Place it ${where}`,
      ],
      commands: [command],
    };
  }

  // Most specific first so "YouTube Shorts" doesn't match the plain YouTube or vertical rules.
  const aspectPhrases: { pattern: RegExp; value: QAspect }[] = [
    { pattern: /\b(shorts)\b/, value: "yt-shorts" },
    { pattern: /\b(4k|uhd)\b/, value: "yt-4k" },
    { pattern: /\b(youtube|1080p|full hd)\b/, value: "yt-1080p" },
    { pattern: /\b(tiktok)\b/, value: "tiktok" },
    { pattern: /\b(instagram|ig)\b.*\b(story|reel)/, value: "ig-story" },
    { pattern: /\b(instagram|ig)\b/, value: "ig-post" },
    { pattern: /\b(thumbnail|cover)\b/, value: "yt-thumb" },
    { pattern: /\b(ultrawide|21:9|cinematic)\b/, value: "21:9" },
    { pattern: /\b(4:3|classic)\b/, value: "4:3" },
    { pattern: /\b(portrait|vertical|9:16|snapchat)\b/, value: "9:16" },
    { pattern: /\b(square|1:1)\b/, value: "1:1" },
    { pattern: /\b(widescreen|landscape|16:9)\b/, value: "16:9" },
  ];
  const aspect = aspectPhrases.find((entry) => entry.pattern.test(text));
  if (aspect) commands.push({ type: "aspect", value: aspect.value });

  if (/\b(pause|stop)\b/.test(text)) {
    commands.push({ type: "playback", value: false });
  } else if (/\b(play|preview)\b/.test(text) && !/\b(display|show)\b/.test(text)) {
    commands.push({ type: "playback", value: true });
  }

  if (/\b(undo|revert|take back)\b/.test(text)) commands.push({ type: "undo" });
  if (/\b(redo|reapply)\b/.test(text)) commands.push({ type: "redo" });
  if (/\b(unmute|sound on|turn sound on)\b/.test(text)) {
    commands.push({ type: "mute", value: false });
  } else if (/\b(mute|quiet|silence|no sound)\b/.test(text)) {
    commands.push({ type: "mute", value: true });
  }
  if (/\b(export|render|download)\b/.test(text)) commands.push({ type: "export" });
  if (/\b(start over|rewind|back to (the )?start)\b/.test(text)) {
    commands.push({ type: "seek", at: 0 });
  }

  const rename = prompt.match(/(?:rename|name|call)\s+(?:the\s+)?project\s+(?:to|as)\s+(.+?)\s*$/i);
  if (rename) {
    const value = rename[1].replace(/^["'“]|["'”]$/g, "").trim().slice(0, 80);
    if (value) commands.push({ type: "projectName", value });
  }

  const many = text.match(/select\s+(?:clips?\s+)?(\d+(?:\s*(?:,|and)\s*\d+)*)/);
  if (many) {
    const ids = (many[1].match(/\d+/g) ?? [])
      .map(Number)
      .filter((n) => n >= 1 && n <= items.length);
    if (ids.length > 1) commands.push({ type: "selectMany", targets: ids });
  }

  const seek = text.match(/(?:go|jump|scrub|move playhead)\s+to\s+([\d:.]+)/);
  if (seek) commands.push({ type: "seek", at: parseTime(seek[1]) });

  const splitAt = text.match(/(?:split|cut|break)\s*(?:it\s*)?(?:at|@)\s*([\d:.]+)/);
  if (splitAt) {
    commands.push({ type: "split", at: parseTime(splitAt[1]) });
  } else if (/\bsplit\b/.test(text) && /\b(playhead|here)\b/.test(text)) {
    commands.push({ type: "split", at: core.playhead });
  }

  // One prompt can ask for several things: "add a title 'X' at 0 and a caption
  // 'Y' at 3" — the offline planner answers the whole sentence, not just the
  // first half, so a compound request still lands as a single undoable batch.
  const elements = splitClauses(prompt)
    .map((clause) => parseElement(clause, core.playhead, true))
    .filter((command): command is AssistantCommand => command !== null)
    .slice(0, 6);
  if (elements.length > 1) {
    commands.push(...elements);
  } else if (elements.length === 1) {
    commands.push(elements[0]);
  }

  // Compositing, animation, transitions and finishing are all renderer-backed
  // local features, so the offline planner can drive them without a key too.
  const single = target ?? "selected";
  /**
   * "it"/"this" only count as a reference when something is actually selected;
   * otherwise "make it blue" reads as a whole-video request instead of
   * dead-ending on a missing selection.
   */
  const hasSelection = Boolean(core.selectedId || core.selectedElementId || core.selectedAudioId);
  const namedTarget = target && target !== "selected" ? target : null;
  const hasTarget = Boolean(namedTarget) || hasSelection;
  /** "the whole video" / "all clips" / "everything" — edit every clip at once. */
  const wantsWhole =
    items.length > 0 &&
    /\b(everything|every clip|each clip|all clips|all of them|whole (?:video|edit|cut|timeline|sequence|thing)|entire (?:video|edit|cut|timeline|sequence)|full (?:video|edit|cut)|throughout|across the (?:whole|entire|video|edit|timeline))\b/.test(
      text,
    );
  /**
   * Requests that ask for a look or a feel are safe to fan out: with nothing
   * selected, "make it warmer" means the whole video, not a dead end. A named
   * clip or an existing selection always wins over the global reading.
   */
  const lookRequest =
    Boolean(parseFx(prompt)) ||
    /\b(warmer|cooler|more contrast|brighter|darker|saturated|desaturate|vignette|filter|grade|glow|blur|grain|glitch|sharpen|pixelate|chromatic|lens flare|motion blur|camera shake|mono|black and white|cinematic|warm look|cool look)\b/.test(
      text,
    );
  const everyClip = items.map((_, index) => index + 1);
  const effectiveTargets: CommandTarget[] | null = namedTarget
    ? [namedTarget]
    : hasSelection
      ? ["selected"]
      : wantsWhole || lookRequest
        ? everyClip
        : null;
  let handled = false;
  let featureMessage: string | null = null;
  const handle = (command: AssistantCommand, message: string) => {
    const needsTarget = "target" in command && command.target === "selected";
    if (needsTarget && !effectiveTargets) {
      featureMessage =
        "Name a clip, or say “all clips” to edit the whole video at once.";
      handled = true;
      return;
    }
    if (command.type === "audioFX" && needsTarget && !core.selectedAudioId) {
      featureMessage = "Select an audio layer first, then ask me to clean it up.";
      handled = true;
      return;
    }
    const baseTarget = (command as { target?: CommandTarget }).target;
    const commandType = command.type as string;
    const targets =
      needsTarget && effectiveTargets && effectiveTargets.length > 1 && commandType !== "removeRange"
        ? effectiveTargets
        : [baseTarget];
    if (needsTarget && targets.length > 1) {
      for (const t of targets) {
        commands.push({ ...command, target: t } as AssistantCommand);
      }
      featureMessage = message
        .replace(/the selection|the selected clip/g, `all ${targets.length} clips`)
        .replace("on its first frame", "on their first frame");
    } else {
      commands.push(command);
      featureMessage = message.replace("on its first frame", "on their first frame");
    }
    handled = true;
  };

  // "cut the section out between 2 and 4" — lift a real time range.
  const range = text.match(
    /(?:remove|delete|cut|clip|lift|take)\s+(?:out\s+)?(?:the\s+)?(?:(?:section|part|range|segment|middle)\s+)?(?:out\s+)?(?:from|between)\s+([\d:.]+)\s*(?:s|sec|seconds)?\s*(?:to|and|through|-|–)\s*([\d:.]+)/,
  );
  if (range) {
    const from = parseTime(range[1]);
    const to = parseTime(range[2]);
    if (to > from) handle(
      { type: "removeRange", from, to },
      `Removed ${from.toFixed(1)}–${to.toFixed(1)}s from the cut and closed the gap.`,
    );
  }

  // Green screen / chroma key / background removal on a clip or overlay.
  if (!handled) {
    const chroma = text.match(/\b(green|blue|red|white|black)\s+(?:screen|backdrop|background)\b/);
    const wantsKey = /\b(green\s*screen|chroma.?key|transparent background|alpha channel|knock out the background|remove (?:the )?background|key out)\b/.test(text);
    if (chroma || wantsKey) {
      const color = chroma?.[1] ?? (/\bblue\b/.test(text) ? "blue" : /\bred\b/.test(text) ? "red" : undefined);
      handle(
        {
          type: "chromaKey", target: single,
          ...(color ? { color } : {}),
          mode: color ? "chroma" : "auto",
        },
        color ? `Keyed the ${color} background out of the selected clip.` : "Removed the background from the selected clip.",
      );
    }
  }

  // Geometric cutout masks.
  if (!handled && /\b(mask|cutout|shape)\b/.test(text)) {
    const shapes: [RegExp, MaskShape][] = [
      [/\bcirc(?:le|ular)\b/, "circle"],
      [/\brect(?:angle|angular)|square\b/, "rectangle"],
      [/\bsplit\b/, "split"],
      [/\bfilmstrip\b/, "filmstrip"],
      [/\bstar\b/, "star"],
    ];
    const mask = shapes.find(([pattern]) => pattern.test(text))?.[1];
    if (mask) {
      const off = /\b(remove|clear|turn off|disable|none)\b/.test(text);
      handle(
        off ? { type: "clearCutout", target: single }
            : { type: "cutoutMask", target: single, mask },
        off ? "Cleared the cutout." : `Applied a ${mask} mask to the selection.`,
      );
    }
  }

  // Transition into a clip, including crossfades and whip pans.
  if (!handled && (
    /\b(transition|crossfade|cross fade|dissolve|whip(?:\s+pan)?|light leak|fade between|fade into|fade in between)\b/.test(text) ||
    /\b(add|put|use|set)\s+(?:a\s+|an\s+)?(?:fade|blur|zoom|slide|wipe|cut)\b/.test(text)
  )) {
    const pairs: [RegExp, TransitionType][] = [
      [/\bcross\s*fade|dissolve\b/, "dissolve"],
      [/\bwhip(?:\s+pan)?\b/, "whip"],
      [/\blight\s*leak\b/, "lightLeak"],
      [/\bblur\b/, "blur"],
      [/\bzoom\b/, "zoom"],
      [/\bslide\b/, "slide"],
      [/\bwipe\b/, "wipe"],
      [/\bcut\b/, "cut"],
      [/\bfade\b/, "fade"],
    ];
    const kind = pairs.find(([pattern]) => pattern.test(text))?.[1] ?? "fade";
    const duration = text.match(/\b(?:for|over)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)?\b/);
    handle(
      {
        type: "transition", kind, target: single,
        ...(duration ? { duration: Math.max(0, Math.min(2, Number(duration[1]))) } : {}),
      },
      `Added a ${kind} transition into the selected clip.`,
    );
  }

  // Stackable, renderer-backed effects.
  if (!handled) {
    const pairs: [RegExp, EffectType][] = [
      [/\b(gaussian blur|motion blur|directional blur|blur|soften|soft focus)\b/, /\bmotion|directional/.test(text) ? "motionBlur" : "blur"],
      [/\b(glow|bloom)\b/, "glow"],
      [/\bglitch\b/, "glitch"],
      [/\b(sharpen|crisp)\b/, "sharpen"],
      [/\b(grain|film texture)\b/, "grain"],
      [/\bpixelate|mosaic\b/, "pixelate"],
      [/\bchromatic|rgb split\b/, "chromatic"],
      [/\bcamera shake|handheld\b/, "cameraShake"],
      [/\blens flare|\bflare\b/, "lensFlare"],
      [/\boutline|edge glow\b/, "outline"],
    ];
    const effect = pairs.find(([pattern]) => pattern.test(text))?.[1];
    if (effect) {
      const mode = /\b(remove|clear|turn off|disable)\b/.test(text) ? "remove" : "add";
      const amount = text.match(/(\d+(?:\.\d+)?)\s*%|intensity\s+(\d+(?:\.\d+)?)/);
      const intensity = amount
        ? Math.min(1, (Number(amount[1] ?? amount[2]) > 1 ? Number(amount[1] ?? amount[2]) / 100 : Number(amount[1] ?? amount[2])))
        : effect === "blur" || effect === "motionBlur" ? 0.3 : 0.35;
      handle(
        { type: "effect", target: single, effect, mode, intensity },
        `${mode === "remove" ? "Removed" : "Applied"} ${effect} on the selected clip.`,
      );
    }
  }

  // Keyframes and preset entrance animations.
  if (!handled && /\b(animate|animation|keyframe|fade in|fade out|slide in|zoom in)\b/.test(text)) {
    if (/\bkeyframe\b/.test(text)) {
      const props: [RegExp, KeyframeProperty][] = [
        [/\bopacity|alpha\b/, "opacity"],
        [/\bscale|size\b/, "scale"],
        [/\brotation|rotate\b/, "rotation"],
        [/\bbrightness|exposure\b/, "brightness"],
        [/\bcontrast\b/, "contrast"],
        [/\bsaturation\b/, "saturation"],
        [/\bblur\b/, "blur"],
        [/\bvolume\b/, "volume"],
        [/\bposition x|x position|\bx\b/, "x"],
        [/\bposition y|y position|\by\b/, "y"],
      ];
      const property = props.find(([pattern]) => pattern.test(text))?.[1] ?? "opacity";
      const at = text.match(/\bat\s+([\d:.]+)/);
      const value = text.match(/(?:to|value|=)\s*(-?\d+(?:\.\d+)?)/);
      handle(
        {
          type: "keyframe", target: single, property,
          time: at ? parseTime(at[1]) : core.playhead,
          value: value ? Number(value[1]) : 1,
        },
        `Added an ${property} keyframe at ${at ? parseTime(at[1]).toFixed(1) : core.playhead.toFixed(1)}s.`,
      );
    } else {
      const preset = /\bslide\b/.test(text) ? "slide" : /\bzoom\b/.test(text) ? "zoom" : "fade";
      handle(
        { type: "animate", target: single, preset },
        `Animated the selection with a ${preset} entrance.`,
      );
    }
  }

  // Playback flags: freeze, reverse, loop, speed ramps.
  if (!handled && /\b(freeze|freeze frame|hold (?:this )?frame|still frame|reverse|backwards|loop|speed ramp|ramp up|ramp down)\b/.test(text)) {
    if (/\bspeed ramp|ramp up|ramp down\b/.test(text)) {
      handle(
        { type: "flags", target: single, patch: { speedRamp: { start: 1, end: /\bramp down|slow\b/.test(text) ? 0.5 : 2 } } },
        "Added a speed ramp to the selected clip.",
      );
    } else {
      const patch = /\breverse|backwards\b/.test(text)
        ? { reverse: true }
        : /\bloop\b/.test(text)
          ? { loop: true }
          : { freeze: true };
      handle(
        { type: "flags", target: single, patch },
        patch.reverse ? "Reversed the selected clip." : patch.loop ? "Looped the selected clip." : "Froze the selected clip on its first frame.",
      );
    }
  }

  // Manual colour grade.
  if (!handled) {
    const patch: SafeGradePatch = {};
    // "grade the whole video" with no named look: a mild film grade is a
    // visible, reversible default rather than a clarifying question.
    if (Object.keys(patch).length === 0 && wantsWhole && /\bgrade\b/.test(text)) {
      patch.exposure = 0.05;
      patch.contrast = 0.12;
    }
    if (/\b(warmer|warm up|more warm)\b/.test(text)) patch.temperature = 0.4;
    else if (/\b(cooler|cool down|more cool)\b/.test(text)) patch.temperature = -0.4;
    if (/\b(more contrast|contrastier|punch up contrast)\b/.test(text)) patch.contrast = 0.35;
    if (/\b(brighter|expose up|lift exposure)\b/.test(text)) patch.exposure = 0.3;
    else if (/\b(darker|expose down|lower exposure)\b/.test(text)) patch.exposure = -0.3;
    if (/\b(more saturated|boost saturation|vibrant colours|vibrant colors)\b/.test(text)) patch.saturation = 0.35;
    else if (/\b(desaturate|less saturated|muted colours|muted colors)\b/.test(text)) patch.saturation = -0.35;
    if (/\b(vignette|dark edges?)\b/.test(text)) patch.vignette = 0.5;
    if (Object.keys(patch).length > 0) handle({ type: "grade", target: single, patch }, "Applied a colour grade to the selection.");
  }

  // Frame tools.
  if (!handled && /\b(reframe|keep (?:the )?subject|vertical crop|auto crop|stabili[sz]e|steady|remove shake|reduce shake)\b/.test(text)) {
    const off = /\b(off|disable|remove|stop)\b/.test(text);
    if (/\bstabili[sz]e|steady|remove shake|reduce shake\b/.test(text)) {
      handle({ type: "stabilize", target: single, enabled: !off }, off ? "Turned stabilisation off." : "Steadied the selected clip.");
    } else {
      handle({ type: "reframe", target: single, enabled: !off }, off ? "Turned auto reframe off." : "Reframed the selection to keep the subject in shot.");
    }
  }

  // Blend modes.
  if (!handled && /\bblend|composite mode\b/.test(text)) {
    const modes: BlendMode[] = ["multiply", "screen", "overlay", "darken", "lighten", "add", "difference", "normal"];
    const mode = modes.find((candidate) => new RegExp(`\\b${candidate}\\b`).test(text)) ?? "screen";
    handle({ type: "blend", target: single, mode }, `Set the selection's blend mode to ${mode}.`);
  }

  // Audio cleanup.
  if (!handled && /\b(denoise|noise reduction|clean up (?:the )?audio|remove (?:the )?noise|normali[sz]e (?:the )?audio|loudness)\b/.test(text)) {
    handle(
      { type: "audioFX", target: single, patch: { noiseReduction: 0.7, normalize: true } },
      "Applied noise reduction and loudness normalisation to the audio.",
    );
  }

  // Markers.
  if (!handled && /\b(marker|mark (?:this|the spot)|bookmark)\b/.test(text) && !/\bbeat\b/.test(text)) {
    const at = text.match(/\bat\s+([\d:.]+)/);
    const label = prompt.match(/["“']([^"”']{1,40})["”']/)?.[1]
      ?? prompt.match(/\b(?:called|named|label(?:led)?)\s+([\w\s-]{1,40})/i)?.[1]?.trim()
      ?? "Marker";
    handle(
      { type: "marker", at: at ? parseTime(at[1]) : core.playhead, label },
      `Added a marker “${label}”.`,
    );
  }

  if (handled) {
    const message = featureMessage ?? "Done.";
    return { message, commands };
  }

  if (/\b(remove|delete|drop|get rid of)\b/.test(text) && target) {
    commands.push({ type: "remove", target });
  } else if (/\b(duplicate|copy|repeat)\b/.test(text) && target) {
    commands.push({ type: "duplicate", target });
  } else if (/\b(merge|join|combine)\b/.test(text) && target) {
    commands.push({ type: "merge", target });
  } else if (/\b(move|reorder|swap)\b/.test(text) && target) {
    const toMatch = text.match(/(?:to|before|after|at)\s+(?:position\s*)?(front|beginning|back|end|\d+)/);
    const toRaw = toMatch?.[1] ?? "back";
    const to =
      toRaw === "front" || toRaw === "beginning"
        ? 1
        : toRaw === "back" || toRaw === "end"
          ? items.length
          : Number(toRaw);
    commands.push({ type: "move", target, to });
  } else if (/\b(select|choose|use|focus on)\b/.test(text) && target) {
    commands.push({ type: "select", target });
  } else if (/\b(trim|shorten|tighten|punchy|shorter|cut down)\b/.test(text) && items.length > 0) {
    const all = /\b(all|every|each)\b/.test(text);
    const targets: CommandTarget[] = all
      ? items.map((_, index) => index + 1)
      : effectiveTargets && effectiveTargets.length > 0
        ? effectiveTargets
        : ["selected"];
    const percent = text.match(/(\d+(?:\.\d+)?)\s*(?:%|percent)/);
    const seconds = text.match(/by\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)/);
    const length = text.match(/(?:to|down to)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)/);
    const head = text.match(/(?:cut|remove)\s+(?:the\s+)?(?:first\s+)?(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)/);

    for (const t of targets) {
      if (length) {
        commands.push({ type: "trim", target: t, out: Number(length[1]) });
      } else if (head && !/\b(shorten|trim)\b/.test(text)) {
        commands.push({ type: "trim", target: t, in: Number(head[1]) });
      } else if (percent) {
        commands.push({ type: "trim", target: t, shortenBy: Number(percent[1]) / 100 });
      } else if (seconds) {
        commands.push({ type: "trim", target: t, shortenBy: 0.2 });
      } else {
        commands.push({ type: "trim", target: t, shortenBy: 0.2 });
      }
    }
  } else {
    const fx = parseFx(prompt);
    if (fx) {
      // A look request with nothing selected edits the whole video.
      const fxTargets = effectiveTargets && effectiveTargets.length > 1 ? effectiveTargets : [target ?? "selected"];
      for (const t of fxTargets) commands.push({ type: "fx", target: t, patch: fx });
    }
  }

  if (commands.length === 0) {
    return {
      message:
        "I can cut the timeline (split, trim, remove a range, reorder), add text, animate numbers (“count from 1 to 10”), apply the local tools (chroma key, masks, grades, effects, transitions, keyframes, reframe, stabilisation, audio cleanup), and run the auto edits on the real media: remove the silence, cut on the beat, split scenes, build a highlight reel, duck the music. Say what to change — on one clip, or “all clips” for the whole video. For example “remove the silence”, “cut on the beat”, or “grade everything”.",
      commands: [],
    };
  }

  return {
    message: describeCommands(commands),
    commands,
  };
}

/** Terse, factual summary of what the batch actually did. */
function describeCommands(commands: AssistantCommand[]): string {
  if (commands.length === 0) return "Nothing to change.";
  const first = commands[0];
  const rest = commands.length - 1;
  const lead = (() => {
    switch (first.type) {
      case "trim": return `Trimmed ${label(first.target)}`;
      case "split": return `Split at ${first.at.toFixed(1)}s`;
      case "removeRange": return `Removed ${first.from.toFixed(1)}–${first.to.toFixed(1)}s`;
      case "chromaKey": return `Keyed the background out of ${label(first.target)}`;
      case "cutoutMask": return `Applied a ${first.mask} mask to ${label(first.target)}`;
      case "clearCutout": return `Cleared the cutout on ${label(first.target)}`;
      case "transition": return `Added a ${first.kind} transition into ${label(first.target)}`;
      case "effect": return `${first.mode === "remove" ? "Removed" : "Applied"} ${first.effect} to ${label(first.target)}`;
      case "grade": return `Graded ${label(first.target)}`;
      case "flags": return `Set ${first.target === "selected" ? "the selection" : first.target}'s playback flags`;
      case "reframe": return `Reframed ${label(first.target)}`;
      case "stabilize": return `Stabilised ${label(first.target)}`;
      case "blend": return `Set ${label(first.target)} to ${first.mode} blending`;
      case "audioFX": return `Cleaned up the audio on ${label(first.target)}`;
      case "marker": return `Added a marker at ${first.at.toFixed(1)}s`;
      case "keyframe": return `Added a ${first.property} keyframe at ${first.time.toFixed(1)}s`;
      case "counter": return `Counting ${first.from} to ${first.to}${first.suffix ?? ""}`;
      case "animate": return `Animated ${label(first.target)}`;
      case "addElement": return `Added ${first.element.kind} “${first.element.label}” at ${(first.element.start ?? 0).toFixed(1)}s`;
      case "aspect": return `Set the frame to ${first.value}`;
      case "useAsset": return `Searched free media for “${first.query ?? first.asset}”`;
      case "fx": return `Set the look on ${label(first.target)}`;
      default: return rest > 0 ? "Edited the timeline" : `Applied ${commands.length} ${commands.length === 1 ? "change" : "changes"} to the timeline`;
    }
  })();
  return rest > 0 ? `${lead}, plus ${rest} more ${rest === 1 ? "change" : "changes"}.` : `${lead}.`;
}

function label(target: CommandTarget): string {
  return target === "selected" ? "the selection" : `clip ${target}`;
}
