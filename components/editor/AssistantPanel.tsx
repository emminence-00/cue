"use client";

import type { RefObject } from "react";
import type { ChatMessage } from "@/lib/assistant/types";
import type { EditorCore } from "@/lib/editor/types";
import type { BriefRequest } from "@/lib/brief/types";
import type { ReferenceStudio } from "@/lib/reference/studio";
import type { ClipImporter } from "@/lib/clips/studio";
import ChatPanel from "../ChatPanel";
import ReferencePanel from "../ReferencePanel";
import BriefPanel from "./BriefPanel";
import ClipsPanel from "./ClipsPanel";
import QuickEditsPanel from "./QuickEditsPanel";

/** Which AI surface the left panel shows. Picked by the editor navbar. */
export type AssistantSurface = "assistant" | "edits" | "clips" | "style" | "brief";

/** A nav id the caller can hand over; anything else falls back to the chat. */
export function assistantSurfaceOf(id: string): AssistantSurface {
  return id === "edits" || id === "clips" || id === "style" || id === "brief" ? id : "assistant";
}

/**
 * The AI surfaces, one at a time. The navbar (see `ASSISTANT_TOOLS`) chooses
 * the surface; this renders it full height — no mode strip inside the panel,
 * no stacked sections fighting for 272px of width.
 */
export default function AssistantPanel({
  surface,
  core,
  messages,
  busy,
  mode,
  provider,
  keyConfigured,
  studio,
  clips,
  clipVisionKey,
  onClipVisionKey,
  aiConfigured,
  onSend,
  onUndo,
  onBuild,
  onBuildFromScript,
  briefBusy,
  briefError,
  inputRef,
}: {
  surface: AssistantSurface;
  core: EditorCore;
  messages: ChatMessage[];
  busy: boolean;
  mode: "ai" | "local" | "checking";
  provider?: string | null;
  keyConfigured?: boolean;
  studio: ReferenceStudio;
  clips: ClipImporter;
  clipVisionKey: string;
  onClipVisionKey: (key: string) => void;
  aiConfigured: boolean;
  onSend: (text: string) => void;
  onUndo: () => void;
  onBuild: (request: BriefRequest) => Promise<void>;
  onBuildFromScript: (script: string, music: boolean) => Promise<void>;
  briefBusy: string | null;
  briefError: string | null;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  if (surface === "edits") {
    return <QuickEditsPanel core={core} onApply={(kind) => studio.quick(kind)} />;
  }

  if (surface === "clips") {
    return <ClipsPanel importer={clips} geminiKey={clipVisionKey} onGeminiKey={onClipVisionKey} />;
  }

  if (surface === "style") {
    return <ReferencePanel core={core} aiConfigured={aiConfigured} studio={studio} />;
  }

  if (surface === "brief") {
    return (
      <BriefPanel
        onBuild={onBuild}
        onBuildFromScript={onBuildFromScript}
        busy={briefBusy}
        error={briefError}
      />
    );
  }

  return (
    <ChatPanel
      messages={messages}
      busy={busy}
      mode={mode}
      provider={provider}
      keyConfigured={keyConfigured}
      timelineOpen
      canUndo
      onSend={onSend}
      onToggleTimeline={() => {}}
      onUndo={onUndo}
      inputRef={inputRef}
    />
  );
}