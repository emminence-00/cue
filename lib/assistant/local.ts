import { buildTimeline, clipMap, type QAspect } from "@/lib/quick";
import type { EditorCore } from "@/lib/editor/types";
import { localAssetIntents } from "./assets";
import type {
  AssistantCommand,
  AssistantReply,
  CommandTarget,
  SafeFx,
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
  else if (/\b(cool|blue tone)\b/.test(text)) patch.filter = "cool";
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

/** Recognise "add text/title/caption at 1 for 2 seconds". */
function parseElement(prompt: string, playhead: number): AssistantCommand | null {
  const kind = prompt.match(/\b(add|create|put)\s+(?:a\s+)?(text|title|caption|sticker)\b/i);
  if (!kind) return null;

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
  const label = (quoted?.[1] ?? afterKind?.[1] ?? kind[2]).trim().slice(0, 80) || "Text";
  const at = prompt.match(/(?:at|@)\s+([\d:.]+)/i);
  const duration = prompt.match(/for\s+([\d:.]+)\s*(?:s|sec|seconds)?/i);

  return {
    type: "addElement",
    element: {
      kind: kindMap[kind[2].toLowerCase()] ?? "text",
      label,
      text: label,
      start: at ? parseTime(at[1]) : playhead,
      duration: duration ? Math.max(0.1, parseTime(duration[1])) : 2,
      x: 0.5,
      y: 0.5,
      animation: "fade",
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

  // No API key: still understand "find me stock footage of X" and let the
  // browser search, download and place the best openly-licensed match.
  const assetIntent = localAssetIntents(prompt)[0];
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
    return {
      message: `Searching free media for “${assetIntent.query}” and placing the best match ${where}.`,
      plan: [
        `Search free providers for ${assetIntent.query}`,
        `Import the best ${assetIntent.kind} result locally`,
        `Place it ${where}`,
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

  const element = parseElement(prompt, core.playhead);
  if (element) commands.push(element);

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
    const targets: CommandTarget[] = all ? items.map((i) => i.index) : target ? [target] : ["selected"];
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
    if (fx) commands.push({ type: "fx", target: target ?? "selected", patch: fx });
  }

  if (commands.length === 0) {
    return {
      message:
        "I can split, trim, remove, duplicate, move, merge, select, seek, play, mute, undo/redo, change the frame, apply a filter or speed, add text, rename the project, and export. Try “split at 3”, “make clip 1 black and white”, or “add text Hello at 1 for 2 seconds”.",
      commands: [],
    };
  }

  return {
    message: `Done — I applied ${commands.length} ${commands.length === 1 ? "change" : "changes"} to the timeline.`,
    commands,
  };
}
