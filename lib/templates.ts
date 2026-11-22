import type { Template } from "./types";

export const BUILT_IN_TEMPLATES: Template[] = [
  {
    id: "beat-drop",
    name: "Beat Drop",
    description: "Hard cuts locked to the kick. Big transitions on every fourth bar.",
    tags: ["hype", "reels", "music"],
    author: "Cue",
    builtIn: true,
    accent: "#D8FF4A",
    createdAt: "2026-01-01T00:00:00.000Z",
    settings: {
      mood: "Hype",
      cutDensity: 9,
      beatAlign: "on-beat",
      transition: "zoom",
      textStyle: "bold",
      colorGrade: "Punch",
      aspect: "9:16",
      bpmTarget: 128,
      energy: 10,
    },
  },
  {
    id: "slow-diary",
    name: "Slow Diary",
    description: "Long takes, soft fades, room to breathe. Made for voice and ambience.",
    tags: ["chill", "vlog", "story"],
    author: "Cue",
    builtIn: true,
    accent: "#9FC6FF",
    createdAt: "2026-01-01T00:00:00.000Z",
    settings: {
      mood: "Intimate",
      cutDensity: 2,
      beatAlign: "free",
      transition: "fade",
      textStyle: "minimal",
      colorGrade: "Warm film",
      aspect: "9:16",
      bpmTarget: 84,
      energy: 3,
    },
  },
  {
    id: "product-spot",
    name: "Product Spot",
    description: "Clean, deliberate cuts with a quiet caption on each beat.",
    tags: ["product", "clean", "ads"],
    author: "Cue",
    builtIn: true,
    accent: "#FFB35C",
    createdAt: "2026-01-01T00:00:00.000Z",
    settings: {
      mood: "Confident",
      cutDensity: 5,
      beatAlign: "on-beat",
      transition: "cut",
      textStyle: "minimal",
      colorGrade: "Neutral",
      aspect: "1:1",
      bpmTarget: 110,
      energy: 6,
    },
  },
  {
    id: "hype-reel",
    name: "Hype Reel",
    description: "Fast, restless, never still. Cuts on halves with captions that hit.",
    tags: ["shorts", "energy", "sport"],
    author: "Cue",
    builtIn: true,
    accent: "#FF6B57",
    createdAt: "2026-01-01T00:00:00.000Z",
    settings: {
      mood: "Explosive",
      cutDensity: 10,
      beatAlign: "half-beat",
      transition: "slide",
      textStyle: "caption",
      colorGrade: "Punch",
      aspect: "9:16",
      bpmTarget: 150,
      energy: 10,
    },
  },
  {
    id: "lofi-loop",
    name: "Lo-fi Loop",
    description: "A slow visual loop for study streams and background ambience.",
    tags: ["lofi", "ambient", "loop"],
    author: "Cue",
    builtIn: true,
    accent: "#A8E6CF",
    createdAt: "2026-01-01T00:00:00.000Z",
    settings: {
      mood: "Dreamy",
      cutDensity: 1,
      beatAlign: "free",
      transition: "fade",
      textStyle: "none",
      colorGrade: "Faded",
      aspect: "1:1",
      bpmTarget: 76,
      energy: 2,
    },
  },
  {
    id: "travel-log",
    name: "Travel Log",
    description: "A steady rhythm of places, with room for the landscape to land.",
    tags: ["travel", "story", "wide"],
    author: "Cue",
    builtIn: true,
    accent: "#F2C14E",
    createdAt: "2026-01-01T00:00:00.000Z",
    settings: {
      mood: "Open",
      cutDensity: 4,
      beatAlign: "on-beat",
      transition: "cut",
      textStyle: "caption",
      colorGrade: "Golden",
      aspect: "16:9",
      bpmTarget: 100,
      energy: 5,
    },
  },

  // Cue interpretations of selected MotionGit catalog entries. These are cut,
  // grade and caption recipes — NOT the original .motion project packages.
  {
    id: "mg-385712",
    name: "Kinetic Tech",
    description:
      "Cue recipe inspired by MotionGit's Kinetic Tech: metallic type energy, light blooms and hard on-beat cuts. A cut/grade interpretation, not the .motion package.",
    tags: ["motiongit", "kinetic", "tech", "open"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#D8FF4A",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Electric",
      cutDensity: 8,
      beatAlign: "on-beat",
      transition: "zoom",
      textStyle: "bold",
      colorGrade: "punch",
      aspect: "16:9",
      bpmTarget: 128,
      energy: 9,
    },
  },
  {
    id: "mg-336980",
    name: "Modern Editorial",
    description:
      "Cue recipe inspired by Modern Editorial: clean information breakdown and measured cuts for narration. A cut/grade interpretation, not the .motion package.",
    tags: ["motiongit", "editorial", "narration"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#9FC6FF",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Measured",
      cutDensity: 4,
      beatAlign: "on-beat",
      transition: "cut",
      textStyle: "caption",
      colorGrade: "none",
      aspect: "16:9",
      bpmTarget: 100,
      energy: 5,
    },
  },
  {
    id: "mg-314486",
    name: "Modern Editorial · Portrait",
    description:
      "Vertical take on the Modern Editorial Cue recipe: the same measured information rhythm in a 9:16 frame.",
    tags: ["motiongit", "editorial", "portrait"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#7DD3FC",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Measured",
      cutDensity: 4,
      beatAlign: "on-beat",
      transition: "cut",
      textStyle: "caption",
      colorGrade: "none",
      aspect: "9:16",
      bpmTarget: 100,
      energy: 5,
    },
  },
  {
    id: "mg-358192",
    name: "Paper Perspective",
    description:
      "Cue recipe inspired by Paper Perspective: tactile card depth, warm grade and sliding reveals for structured explanations.",
    tags: ["motiongit", "paper", "explainer"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#F2C14E",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Tactile",
      cutDensity: 5,
      beatAlign: "on-beat",
      transition: "slide",
      textStyle: "minimal",
      colorGrade: "warm",
      aspect: "16:9",
      bpmTarget: 96,
      energy: 5,
    },
  },
  {
    id: "mg-304634",
    name: "Dark Dimensional Stage",
    description:
      "Cue recipe inspired by the Dark Dimensional Stage: cool, spacious multi-screen pacing for product and case-study footage.",
    tags: ["motiongit", "cinematic", "product"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#A78BFA",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Cinematic",
      cutDensity: 4,
      beatAlign: "free",
      transition: "zoom",
      textStyle: "caption",
      colorGrade: "cool",
      aspect: "16:9",
      bpmTarget: 92,
      energy: 6,
    },
  },
  {
    id: "mg-553346",
    name: "Tech Console",
    description:
      "Cue recipe inspired by Tech Console: analytical, console-like cutting with a cool grade for technical walkthroughs.",
    tags: ["motiongit", "tech", "console"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#7DD3FC",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Analytical",
      cutDensity: 6,
      beatAlign: "on-beat",
      transition: "cut",
      textStyle: "caption",
      colorGrade: "cool",
      aspect: "16:9",
      bpmTarget: 110,
      energy: 6,
    },
  },
  {
    id: "mg-762139",
    name: "Vibrant Poster",
    description:
      "Cue recipe inspired by Vibrant Poster: high-contrast poster energy, big type and punchy transitions.",
    tags: ["motiongit", "poster", "bold"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#FF6B57",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Bold",
      cutDensity: 7,
      beatAlign: "on-beat",
      transition: "zoom",
      textStyle: "bold",
      colorGrade: "punch",
      aspect: "16:9",
      bpmTarget: 120,
      energy: 8,
    },
  },
  {
    id: "mg-257987",
    name: "Swiss Grid",
    description:
      "Cue recipe inspired by Swiss Grid: precise, quiet cuts and restrained captions for data and statistics.",
    tags: ["motiongit", "swiss", "knowledge"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#E5E5E5",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Precise",
      cutDensity: 3,
      beatAlign: "free",
      transition: "cut",
      textStyle: "minimal",
      colorGrade: "none",
      aspect: "16:9",
      bpmTarget: 90,
      energy: 3,
    },
  },
  {
    id: "mg-173723",
    name: "Chalkboard",
    description:
      "Cue recipe inspired by Chalkboard: soft fades and a gentle grade for step-by-step teaching footage.",
    tags: ["motiongit", "chalkboard", "teaching"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#A8E6CF",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Instructive",
      cutDensity: 3,
      beatAlign: "free",
      transition: "fade",
      textStyle: "minimal",
      colorGrade: "soft",
      aspect: "16:9",
      bpmTarget: 84,
      energy: 3,
    },
  },
  {
    id: "mg-880856",
    name: "Growing Mind Map",
    description:
      "Cue recipe inspired by Growing Mind Map: branching, sliding reveals and a warm grade for layered ideas.",
    tags: ["motiongit", "mindmap", "knowledge"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#86EFAC",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Curious",
      cutDensity: 4,
      beatAlign: "free",
      transition: "slide",
      textStyle: "minimal",
      colorGrade: "warm",
      aspect: "16:9",
      bpmTarget: 94,
      energy: 4,
    },
  },
  {
    id: "mg-252912",
    name: "Pixel Platformer",
    description:
      "Cue recipe inspired by Pixel Platformer: playful, fast slide-cuts and a saturated grade for product demos.",
    tags: ["motiongit", "pixel", "playful"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#F472B6",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Playful",
      cutDensity: 9,
      beatAlign: "on-beat",
      transition: "slide",
      textStyle: "bold",
      colorGrade: "punch",
      aspect: "16:9",
      bpmTarget: 140,
      energy: 10,
    },
  },
  {
    id: "mg-638039",
    name: "Signal Glitch",
    description:
      "Cue recipe inspired by Signal Glitch: restless hard cuts and a cool grade for photo transitions.",
    tags: ["motiongit", "glitch", "photos"],
    author: "MotionGit × Cue",
    builtIn: true,
    accent: "#F97066",
    createdAt: "2026-11-22T00:00:00.000Z",
    settings: {
      mood: "Restless",
      cutDensity: 10,
      beatAlign: "half-beat",
      transition: "cut",
      textStyle: "bold",
      colorGrade: "cool",
      aspect: "16:9",
      bpmTarget: 150,
      energy: 10,
    },
  },
];

export const TEMPLATE_STORAGE_KEY = "cue.templates.v1";

export function loadTemplates(): Template[] {
  if (typeof window === "undefined") return BUILT_IN_TEMPLATES;
  try {
    const raw = window.localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (!raw) return BUILT_IN_TEMPLATES;
    const custom = JSON.parse(raw) as Template[];
    if (!Array.isArray(custom)) return BUILT_IN_TEMPLATES;
    return [...custom, ...BUILT_IN_TEMPLATES];
  } catch {
    return BUILT_IN_TEMPLATES;
  }
}

export function saveCustomTemplates(templates: Template[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates));
}

export function loadCustomTemplates(): Template[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Template[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function newTemplateId() {
  return `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
