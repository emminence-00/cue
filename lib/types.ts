export type Aspect = "9:16" | "1:1" | "16:9";
export type Transition = "cut" | "fade" | "zoom" | "slide";
export type BeatAlign = "on-beat" | "half-beat" | "free";
export type TextStyle = "bold" | "minimal" | "caption" | "none";

export interface TemplateSettings {
  mood: string;
  cutDensity: number;
  beatAlign: BeatAlign;
  transition: Transition;
  textStyle: TextStyle;
  colorGrade: string;
  aspect: Aspect;
  bpmTarget: number | null;
  energy: number;
}

export interface Template {
  id: string;
  name: string;
  description: string;
  tags: string[];
  author: string;
  builtIn: boolean;
  accent: string;
  settings: TemplateSettings;
  createdAt: string;
}

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  duration: number | null;
  thumbnail: string | null;
}

export interface MediaClip {
  id: string;
  name: string;
  type: "video" | "image" | "audio";
  url: string;
  duration: number | null;
  size: number;
}

export interface EditSegment {
  id: string;
  clipId: string;
  sourceStart: number;
  duration: number;
  beatIndex: number;
  caption: string | null;
  transition: Transition;
}

export interface EditPlan {
  title: string;
  notes: string;
  segments: EditSegment[];
}

export type Provider = "openrouter" | "openai" | "gemini" | "nim";

/** Speech providers. "browser" uses the voices installed on the device. */
export type TTSProviderId = "elevenlabs" | "openai" | "gemini" | "browser";
export type ServerTTSProviderId = Exclude<TTSProviderId, "browser">;

export interface TTSVoice {
  id: string;
  label: string;
  hint?: string;
}

export interface TTSStatus {
  /** Server providers with a key in the environment. */
  available: ServerTTSProviderId[];
  configured: boolean;
  /** The browser voices are always offered; the client checks support. */
  browser: boolean;
}

export interface ProviderStatus {
  provider: Provider | null;
  available: Provider[];
  model: string | null;
  configured: boolean;
  /** The assistant is orchestrated with a LangGraph state machine. */
  engine: "langgraph";
  tts: TTSStatus;
  /** Where the active provider choice came from, for the Settings UI. */
  source?: "saved" | "environment" | null;
  /** Presence flags only — API keys are never returned to the browser. */
  savedKeys?: Partial<Record<Provider, boolean>>;
  savedModels?: Partial<Record<Provider, string>>;
}
