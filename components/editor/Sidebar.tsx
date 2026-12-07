"use client";

import {
  AudioLines,
  Captions,
  Clapperboard,
  Eraser,
  Film,
  ImagePlus,
  Mic2,
  Palette,
  Music2,
  ScanLine,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sticker,
  SwatchBook,
  Type,
  Wand2,
  WandSparkles,
} from "lucide-react";

export type ToolSection =
  | "media"
  | "assets"
  | "audio"
  | "music"
  | "voice"
  | "text"
  | "stickers"
  | "effects"
  | "transitions"
  | "filters"
  | "cutout"
  | "aimedia"
  | "color"
  | "reframe"
  | "captions"
  | "assistant"
  | "edits"
  | "clips"
  | "style"
  | "brief";

/**
 * The manual tools — the left-hand group of the editor navbar. The language-
 * driven surfaces are their own group: see `ASSISTANT_TOOLS`.
 */
export const TOOLS: { id: ToolSection; label: string; icon: typeof Film }[] = [
  { id: "media", label: "Media", icon: Clapperboard },
  { id: "audio", label: "Audio", icon: AudioLines },
  { id: "music", label: "Music", icon: Music2 },
  { id: "voice", label: "Voice", icon: Mic2 },
  { id: "text", label: "Text", icon: Type },
  { id: "stickers", label: "Stickers", icon: Sticker },
  { id: "effects", label: "Effects", icon: WandSparkles },
  { id: "transitions", label: "Transitions", icon: Film },
  { id: "filters", label: "Filters", icon: SlidersHorizontal },
  { id: "color", label: "Colour", icon: Palette },
  { id: "cutout", label: "Cutout", icon: Eraser },
  { id: "reframe", label: "Reframe", icon: ScanLine },
  { id: "captions", label: "Captions", icon: Captions },
  { id: "aimedia", label: "AI Media", icon: ImagePlus },
  { id: "assets", label: "Find", icon: Search },
];

/**
 * Tool-strip grouping. Tools are listed in this order; a divider renders
 * before each id after the first, so the long strip reads in three short
 * families (source material · style · finishing) instead of 15 equals.
 */
export const TOOL_DIVIDERS_BEFORE = new Set<string>(["media", "text", "cutout"]);

/**
 * The AI surfaces — one group in the editor navbar, so nothing language-driven
 * is buried inside a panel any more. Each item shows exactly one surface in the
 * left panel instead of stacking them.
 */
export const ASSISTANT_TOOLS: { id: ToolSection; label: string; icon: typeof Film }[] = [
  { id: "assistant", label: "Assistant", icon: Sparkles },
  { id: "edits", label: "Edits", icon: Wand2 },
  { id: "clips", label: "Clips", icon: ImagePlus },
  { id: "style", label: "Style", icon: SwatchBook },
  { id: "brief", label: "Brief", icon: Clapperboard },
];

export const ASSISTANT_SECTIONS = new Set<string>(["assistant", "edits", "clips", "style", "brief"]);

export default function Sidebar({
  active,
  onChange,
  onOpenSettings,
}: {
  active: ToolSection;
  onChange: (section: ToolSection) => void;
  onOpenSettings: () => void;
}) {
  return (
    <nav
      aria-label="Editor tools"
      className="flex w-14 shrink-0 flex-col border-r border-line bg-panel"
    >
      <div className="editor-scroll flex flex-1 flex-col overflow-y-auto py-1">
        {TOOLS.map((tool) => {
          const Icon = tool.icon;
          return (
            <button
              key={tool.id}
              type="button"
              title={tool.label}
              aria-label={tool.label}
              aria-pressed={active === tool.id}
              onClick={() => onChange(tool.id)}
              className="rail-btn"
              data-active={active === tool.id}
            >
              <Icon size={17} strokeWidth={1.7} />
              <span className="text-[10px] font-medium leading-none">{tool.label}</span>
            </button>
          );
        })}
      </div>
      <div className="border-t border-line py-1">
        <button
          type="button"
          title="Assistant"
          aria-label="Assistant"
          aria-pressed={active === "assistant"}
          onClick={() => onChange("assistant")}
          className="rail-btn"
          data-active={active === "assistant"}
        >
          <Sparkles size={17} strokeWidth={1.7} />
          <span className="text-[10px] font-medium leading-none">Assistant</span>
        </button>
        <button
          type="button"
          title="Project settings"
          aria-label="Project settings"
          onClick={onOpenSettings}
          className="rail-btn"
        >
          <SlidersHorizontal size={17} strokeWidth={1.7} />
          <span className="text-[10px] font-medium leading-none">Settings</span>
        </button>
      </div>
    </nav>
  );
}
