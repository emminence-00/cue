import { buildTimeline, clipMap, type QAspect } from "@/lib/quick";
import type { EditorCore } from "@/lib/editor/types";
import type { BlendMode, EffectType, KeyframeProperty, TransitionType } from "@/lib/editor/effects";
import type { MaskShape } from "@/lib/editor/cutout";
import { localAssetIntents } from "./assets";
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

  // Finishing requests name stock-ish nouns ("transition", "mask", "glow")
  // but are local edits, not searches. Keep them away from the Find planner.
  const localFeature =
    /\b(green screen|chroma.?key|transparent background|remove (?:the )?background|cutout|(?:circle|rectangle|rectangular|square|split|filmstrip|star)\s+mask|transition|crossfade|dissolve|whip(?:\s+pan)?|light leak|keyframe|animate|animation|freeze|reverse|backwards|speed ramp|reframe|stabilis|steady|remove shake|blend mode|denoise|noise reduction|clean up (?:the )?audio|normali[sz]e (?:the )?audio|loudness|marker|bookmark|glitch|glow|bloom|motion blur|lens flare|vignette|warmer|cooler|more contrast|brighter|darker|saturated|desaturate|freeze frame|hold (?:this )?frame)\b/.test(text) ||
    /(?:remove|delete|cut|clip|lift|take)\s+(?:out\s+)?(?:the\s+)?(?:(?:section|part|range|segment|middle)\s+)?(?:out\s+)?(?:from|between)\s+[\d:.]+\s*(?:s|sec|seconds)?\s*(?:to|and|through|-|–)\s*[\d:.]+/.test(text);

  // No API key: still understand "find me stock footage of X" and let the
  // browser search, download and place the best openly-licensed match.
  const assetIntent = localFeature ? null : localAssetIntents(prompt)[0];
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

  // Compositing, animation, transitions and finishing are all renderer-backed
  // local features, so the offline planner can drive them without a key too.
  const single = target ?? "selected";
  const hasTarget = Boolean(target) || Boolean(core.selectedId || core.selectedElementId || core.selectedAudioId);
  let handled = false;
  let featureMessage: string | null = null;
  const handle = (command: AssistantCommand, message: string) => {
    const needsTarget = "target" in command && command.target === "selected";
    if (needsTarget && !hasTarget) {
      featureMessage = "Select a clip, overlay or audio layer first, then try again.";
      handled = true;
      return;
    }
    if (command.type === "audioFX" && needsTarget && !core.selectedAudioId) {
      featureMessage = "Select an audio layer first, then ask me to clean it up.";
      handled = true;
      return;
    }
    commands.push(command);
    featureMessage = message;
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
        : 0.5;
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
  if (!handled && /\b(reframe|keep (?:the )?subject|vertical crop|auto crop|stabilis|steady|remove shake|reduce shake)\b/.test(text)) {
    const off = /\b(off|disable|remove|stop)\b/.test(text);
    if (/\bstabilis|steady|remove shake|reduce shake\b/.test(text)) {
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
        "I can split, trim, cut a section out, remove, duplicate, move, merge, select, seek, play, mute, undo/redo, change the frame, add text, rename and export. I also drive the visual tools: green screen and shape cutouts, filters, colour grades, effects, transitions, keyframes and animations, freeze/reverse/loop/speed ramps, reframe, stabilisation, blend modes, audio cleanup and markers. Try “green screen clip 1”, “add a dissolve”, “animate clip 1”, or “cut the section out between 2 and 4”.",
      commands: [],
    };
  }

  return {
    message: `Done — I applied ${commands.length} ${commands.length === 1 ? "change" : "changes"} to the timeline.`,
    commands,
  };
}
