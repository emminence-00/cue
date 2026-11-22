"use client";

import {
  AudioLines,
  Bot,
  Captions,
  Clapperboard,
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
  Type,
  WandSparkles,
} from "lucide-react";

export type ToolSection =
  | "ai"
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
  | "pilot"
  | "captions"
  | "assistant";

export const TOOLS: { id: ToolSection; label: string; icon: typeof Film }[] = [
  { id: "ai", label: "AI Edit", icon: Sparkles },
  { id: "media", label: "Media", icon: Clapperboard },
  { id: "audio", label: "Audio", icon: AudioLines },
  { id: "music", label: "Music", icon: Music2 },
  { id: "text", label: "Text", icon: Type },
  { id: "stickers", label: "Stickers", icon: Sticker },
  { id: "effects", label: "Effects", icon: WandSparkles },
  { id: "transitions", label: "Transitions", icon: Film },
  { id: "filters", label: "Filters", icon: SlidersHorizontal },
  { id: "cutout", label: "Cutout", icon: WandSparkles },
  { id: "aimedia", label: "AI Media", icon: ImagePlus },
  { id: "color", label: "Colour", icon: Palette },
  { id: "reframe", label: "Reframe", icon: ScanLine },
  { id: "pilot", label: "EditPilot", icon: Bot },
  { id: "captions", label: "Captions", icon: Captions },
  { id: "assets", label: "Find", icon: Search },
  { id: "voice", label: "Voice", icon: Mic2 },
  { id: "assistant", label: "Assistant", icon: Sparkles },
];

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
