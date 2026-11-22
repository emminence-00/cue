import { emptyCore, type EditorCore } from "@/lib/editor/types";
import type { QKind, QSegment } from "@/lib/quick";
import type { TimelineSnapshot } from "./types";

/** Rebuild the minimal editor state the command resolver needs from a browser snapshot. */
export function snapshotToCore(snapshot: TimelineSnapshot): EditorCore {
  const base = emptyCore();
  const segments: QSegment[] = (snapshot.segments ?? []).map((s) => ({
    id: s.id,
    clipId: s.clipId,
    in: s.in,
    out: s.out,
    ...(s.fx ? { fx: s.fx } : {}),
  }));
  const selected = (snapshot.segments ?? []).find(
    (s) => s.index === snapshot.selectedIndex,
  );

  return {
    ...base,
    projectName: snapshot.projectName ?? base.projectName,
    clips: (snapshot.clips ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind as QKind,
      url: "",
      duration: c.duration,
      width: 0,
      height: 0,
      size: 0,
    })),
    segments,
    elements: snapshot.elements ?? [],
    audioLayers: snapshot.audioLayers ?? [],
    selectedId: selected?.id ?? null,
    selectedElementId: snapshot.selectedElementId ?? null,
    selectedAudioId: snapshot.selectedAudioId ?? null,
    multiSelectedIds: snapshot.multiSelectedIds ?? [],
    playhead: snapshot.playhead ?? 0,
    aspect: snapshot.aspect ?? "16:9",
  };
}
