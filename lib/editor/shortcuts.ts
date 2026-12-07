/** Remappable, platform-aware keyboard shortcuts for the editor. */

export type ShortcutAction =
  | "playPause"
  | "reverse"
  | "pause"
  | "forward"
  | "previousFrame"
  | "nextFrame"
  | "goStart"
  | "goEnd"
  | "split"
  | "bladeTool"
  | "selectTool"
  | "handTool"
  | "zoomTool"
  | "markerTool"
  | "showShortcuts"
  | "delete"
  | "cancel"
  | "undo"
  | "redo"
  | "copy"
  | "paste"
  | "cut"
  | "duplicate"
  | "selectAll"
  | "save"
  | "zoomIn"
  | "zoomOut"
  | "zoomFit"
  | "fullscreen"
  | "toggleTimeline"
  | "jumpNextClip"
  | "jumpPrevClip"
  | "jumpNextEdit"
  | "jumpPrevEdit"
  | "jumpNextMarker"
  | "jumpPrevMarker"
  | "markIn"
  | "markOut"
  | "bringForward"
  | "sendBackward";

/** `Mod` is Cmd on macOS and Ctrl everywhere else. */
export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  playPause: "Space",
  reverse: "J",
  pause: "K",
  forward: "L",
  previousFrame: "ArrowLeft",
  nextFrame: "ArrowRight",
  goStart: "Home",
  goEnd: "End",
  split: "S",
  bladeTool: "B",
  selectTool: "V",
  handTool: "H",
  zoomTool: "Z",
  markerTool: "M",
  showShortcuts: "?",
  delete: "Delete",
  cancel: "Escape",
  undo: "Mod+Z",
  redo: "Mod+Shift+Z",
  copy: "Mod+C",
  paste: "Mod+V",
  cut: "Mod+X",
  duplicate: "Mod+D",
  selectAll: "Mod+A",
  save: "Mod+S",
  zoomIn: "+",
  zoomOut: "-",
  zoomFit: "0",
  fullscreen: "F",
  toggleTimeline: "T",
  jumpNextClip: "Shift+ArrowRight",
  jumpPrevClip: "Shift+ArrowLeft",
  jumpNextEdit: "Alt+ArrowRight",
  jumpPrevEdit: "Alt+ArrowLeft",
  jumpNextMarker: "Mod+ArrowRight",
  jumpPrevMarker: "Mod+ArrowLeft",
  markIn: "I",
  markOut: "O",
  bringForward: "]",
  sendBackward: "[",
};

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  playPause: "Play / pause",
  reverse: "Reverse playback",
  pause: "Pause playback",
  forward: "Forward playback",
  previousFrame: "Previous frame",
  nextFrame: "Next frame",
  goStart: "Go to beginning",
  goEnd: "Go to end",
  split: "Split clip",
  bladeTool: "Blade tool",
  selectTool: "Selection tool",
  handTool: "Hand / pan tool",
  zoomTool: "Zoom tool",
  markerTool: "Marker tool",
  showShortcuts: "Keyboard shortcuts & settings",
  delete: "Delete selection",
  cancel: "Cancel operation",
  undo: "Undo",
  redo: "Redo",
  copy: "Copy",
  paste: "Paste",
  cut: "Cut",
  duplicate: "Duplicate",
  selectAll: "Select all",
  save: "Save project",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomFit: "Fit timeline",
  fullscreen: "Fullscreen preview",
  toggleTimeline: "Show / hide timeline",
  jumpNextClip: "Next clip",
  jumpPrevClip: "Previous clip",
  jumpNextEdit: "Next edit point",
  jumpPrevEdit: "Previous edit point",
  jumpNextMarker: "Next marker",
  jumpPrevMarker: "Previous marker",
  markIn: "Set play-in",
  markOut: "Set play-out",
  bringForward: "Bring forward",
  sendBackward: "Send backward",
};

/** Normalised combo string for a keyboard event. */
export function comboFromEvent(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.metaKey) parts.push("Mod");
  if (e.ctrlKey && !e.metaKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  let key = e.key;
  if (key === " ") key = "Space";
  if (key === "+" || key === "=") key = "+";
  if (key === "-") key = "-";
  // Apple keyboards label the key above Return "Delete", but every browser
  // reports that physical key as "Backspace" (forward delete is "Delete").
  // Normalising it here keeps one binding that works on both layouts.
  if (key === "Backspace") key = "Delete";
  if (key.length === 1) key = key.toUpperCase();
  if (key === "Meta" || key === "Control" || key === "Alt" || key === "Shift") return "";
  // "+" and "?" require Shift on most layouts; treat the shifted key as the bare key.
  if ((key === "+" || key === "?") && parts[parts.length - 1] === "Shift") parts.pop();
  parts.push(key);
  return parts.join("+");
}

export function matchesShortcut(e: KeyboardEvent, combo: string): boolean {
  return comboFromEvent(e) === combo.replace(/\s/g, "");
}

/** Display form: Cmd/Ctrl symbols on the current platform. */
export function formatCombo(combo: string, isMac: boolean): string {
  // A leading/trailing "+" is the plus key, not a modifier separator.
  // "Shift++" therefore tokenises to ["Shift", "+"], while "+" stays ["+"].
  const parts: string[] = [];
  let part = "";
  for (const char of combo) {
    if (char === "+" && part) {
      parts.push(part);
      part = "";
    } else {
      part += char;
    }
  }
  if (part) parts.push(part);
  return parts
    .map((token) => {
      if (token === "Mod") return isMac ? "⌘" : "Ctrl";
      if (token === "Shift") return isMac ? "⇧" : "Shift";
      if (token === "Alt") return isMac ? "⌥" : "Alt";
      if (token === "Space") return "Space";
      if (token === "ArrowLeft") return "←";
      if (token === "ArrowRight") return "→";
      return token;
    })
    .join(isMac ? "" : "+");
}

/** Two actions must never share a combo; remapping rejects conflicting values. */
export function conflicts(map: Record<string, string>): [string, string][] {
  const entries = Object.entries(map);
  const found: [string, string][] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (entries[i][1] && entries[i][1] === entries[j][1]) {
        found.push([entries[i][0], entries[j][0]]);
      }
    }
  }
  return found;
}
