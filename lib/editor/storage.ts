import { CANVAS_PRESET_IDS, canvasSize, type QClip } from "@/lib/quick";
import { projectDuration } from "./duration";
import { defaultTracks, type EditorCore } from "./types";

const PROJECT_KEY = "cue.project.v1";
const DB_NAME = "cue-media";
const DB_VERSION = 2;
const STORE = "files";
/** Saved `.cue` timeline templates, kept as whole files with their media. */
const TEMPLATE_STORE = "templates";

interface StoredProject {
  core: Omit<EditorCore, "clips" | "playing"> & {
    clips: Omit<QClip, "url" | "thumb">[];
  };
  savedAt: number;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(TEMPLATE_STORE)) {
        db.createObjectStore(TEMPLATE_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function saveMediaFile(id: string, file: File): Promise<void> {
  await withStore("readwrite", (store) => store.put({ id, file }));
}

export async function deleteMediaFile(id: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(id));
}

/** Every media byte this browser holds, keyed by clip id. Used to build `.cue` files. */
export async function loadAllMediaFiles(): Promise<Map<string, File>> {
  const files = new Map<string, File>();
  const db = await openDb();
  if (!db) return files;
  await new Promise<void>((resolve) => {
    try {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      request.onsuccess = () => {
        for (const row of request.result as { id: string; file: File }[]) {
          if (row?.id && row.file instanceof Blob) files.set(row.id, row.file as File);
        }
        resolve();
      };
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
  return files;
}

/** Metadata and bytes for a saved timeline template. */
export interface TimelineTemplateRecord {
  id: string;
  name: string;
  savedAt: number;
  size: number;
  blob: Blob;
}

export interface TimelineTemplateInfo {
  id: string;
  name: string;
  savedAt: number;
  size: number;
}

async function withTemplateStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TEMPLATE_STORE, mode);
      const request = run(tx.objectStore(TEMPLATE_STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function listTimelineTemplates(): Promise<TimelineTemplateInfo[]> {
  const rows = await withTemplateStore<TimelineTemplateRecord[]>("readonly", (store) => store.getAll());
  return (rows ?? [])
    .map(({ id, name, savedAt, size }) => ({ id, name, savedAt, size }))
    .sort((a, b) => b.savedAt - a.savedAt);
}

export async function saveTimelineTemplate(record: TimelineTemplateRecord): Promise<void> {
  await withTemplateStore("readwrite", (store) => store.put(record));
}

export async function getTimelineTemplate(id: string): Promise<TimelineTemplateRecord | null> {
  return (await withTemplateStore<TimelineTemplateRecord>("readonly", (store) => store.get(id))) ?? null;
}

export async function deleteTimelineTemplate(id: string): Promise<void> {
  await withTemplateStore("readwrite", (store) => store.delete(id));
}

export async function saveProject(core: EditorCore): Promise<number> {
  const savedAt = Date.now();
  const payload: StoredProject = {
    savedAt,
    core: {
      ...core,
      clips: core.clips.map(({ url: _url, thumb: _thumb, ...rest }) => rest),
    },
  };
  try {
    localStorage.setItem(PROJECT_KEY, JSON.stringify(payload));
  } catch {
    /* storage full or disabled — the editor keeps working in memory */
  }
  return savedAt;
}

/** Rebuild a playable core from serialised clips and their media bytes. */
export function restoreCore(
  stored: StoredProject["core"],
  files: Map<string, File>,
  fallbackUrls: Map<string, string> = new Map(),
): EditorCore {
  const clips: QClip[] = [];
  for (const item of stored.clips) {
    const file = files.get(item.id);
    const url = file ? URL.createObjectURL(file) : fallbackUrls.get(item.id);
    if (!url) continue;
    clips.push({
      ...item,
      url,
      thumb: item.kind === "image" ? url : undefined,
    });
  }

  // Segments and elements that pointed at missing media are dropped, not left broken.
  const ids = new Set(clips.map((c) => c.id));
  const segments = (stored.segments ?? []).filter((s) => ids.has(s.clipId));
  const elements = (stored.elements ?? []).filter((e) => !e.clipId || ids.has(e.clipId));
  const audioLayers = (stored.audioLayers ?? []).filter((a) => ids.has(a.clipId));
  const segmentIds = new Set(segments.map((s) => s.id));
  const elementIds = new Set(elements.map((e) => e.id));
  const audioIds = new Set(audioLayers.map((a) => a.id));
  const total = projectDuration({ ...stored, clips, segments, elements, audioLayers, playing: false });
  const custom = canvasSize("custom", stored.customWidth, stored.customHeight);
  const playhead = Math.max(
    0,
    Math.min(Number.isFinite(stored.playhead) ? stored.playhead : 0, Math.max(0, total - 0.001)),
  );

  return {
    ...stored,
    clips,
    playing: false,
    aspect: CANVAS_PRESET_IDS.includes(stored.aspect) ? stored.aspect : "16:9",
    customWidth: custom.w,
    customHeight: custom.h,
    segments,
    elements,
    audioLayers,
    tracks: Array.isArray(stored.tracks) && stored.tracks.length ? stored.tracks : defaultTracks(),
    markers: Array.isArray(stored.markers) ? stored.markers : [],
    keyframes: Array.isArray(stored.keyframes) ? stored.keyframes : [],
    transitions: Array.isArray(stored.transitions) ? stored.transitions : [],
    inPoint: stored.inPoint ?? null,
    outPoint: stored.outPoint ?? null,
    playhead,
    selectedId: stored.selectedId && segmentIds.has(stored.selectedId) ? stored.selectedId : null,
    selectedElementId:
      stored.selectedElementId && elementIds.has(stored.selectedElementId) ? stored.selectedElementId : null,
    selectedAudioId:
      stored.selectedAudioId && audioIds.has(stored.selectedAudioId) ? stored.selectedAudioId : null,
    multiSelectedIds: (stored.multiSelectedIds ?? []).filter(
      (id) => segmentIds.has(id) || elementIds.has(id) || audioIds.has(id),
    ),
  };
}

export async function loadProject(): Promise<{
  core: EditorCore;
  files: Map<string, File>;
  savedAt: number;
} | null> {
  let payload: StoredProject | null = null;
  try {
    const raw = localStorage.getItem(PROJECT_KEY);
    if (raw) payload = JSON.parse(raw) as StoredProject;
  } catch {
    return null;
  }
  if (!payload?.core || typeof payload.core !== "object") return null;

  const files = await loadAllMediaFiles();
  const core = restoreCore(payload.core, files);
  return { core, files, savedAt: payload.savedAt };
}

export async function clearProject(): Promise<void> {
  try {
    localStorage.removeItem(PROJECT_KEY);
  } catch {
    /* ignore */
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
}
