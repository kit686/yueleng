import type { MoodId, MoodPalette, PaletteColors } from "../types/lume";

export const DEFAULT_PALETTES: MoodPalette[] = [
  {
    id: "nocturne",
    label_en: "NOCTURNE",
    label_zh: "夜曲",
    subtitle: "钢琴 · 深夜民谣 · 沉静抒情",
    primary_hex: "#151B30",
    secondary_hex: "#546EA3",
    accent_hex: "#E0D8C8",
    colors: {
      primary: [0.082, 0.106, 0.188],
      secondary: [0.329, 0.431, 0.639],
      accent: [0.878, 0.847, 0.784],
    },
  },
  {
    id: "amber",
    label_en: "AMBER",
    label_zh: "琥珀爵士",
    subtitle: "爵士 · 灵魂乐 · 温润器乐",
    primary_hex: "#2B1912",
    secondary_hex: "#CE813E",
    accent_hex: "#F2CA8C",
    colors: {
      primary: [0.169, 0.098, 0.071],
      secondary: [0.808, 0.506, 0.243],
      accent: [0.949, 0.792, 0.549],
    },
  },
  {
    id: "velvet",
    label_en: "VELVET",
    label_zh: "丝绒微醺",
    subtitle: "Lo-fi · 独立流行 · 梦幻复古",
    primary_hex: "#271625",
    secondary_hex: "#BE6E84",
    accent_hex: "#EBBDA6",
    colors: {
      primary: [0.153, 0.086, 0.145],
      secondary: [0.745, 0.431, 0.518],
      accent: [0.922, 0.741, 0.651],
    },
  },
  {
    id: "solaris",
    label_en: "SOLARIS",
    label_zh: "炽阳电波",
    subtitle: "电子 · 合成器波 · 律动舞曲",
    primary_hex: "#1C113A",
    secondary_hex: "#8252EA",
    accent_hex: "#4FDAD6",
    colors: {
      primary: [0.11, 0.067, 0.227],
      secondary: [0.51, 0.322, 0.918],
      accent: [0.31, 0.855, 0.839],
    },
  },
  {
    id: "verdant",
    label_en: "VERDANT",
    label_zh: "雾林呼吸",
    subtitle: "环境音乐 · 新古典 · 空灵声景",
    primary_hex: "#0E2421",
    secondary_hex: "#4C9484",
    accent_hex: "#BCE0D6",
    colors: {
      primary: [0.055, 0.141, 0.129],
      secondary: [0.298, 0.58, 0.518],
      accent: [0.737, 0.878, 0.839],
    },
  },
  {
    id: "vermilion",
    label_en: "VERMILION",
    label_zh: "熔岩余烬",
    subtitle: "摇滚 · 史诗配乐 · 炽烈情绪",
    primary_hex: "#2B1115",
    secondary_hex: "#D14936",
    accent_hex: "#EDA052",
    colors: {
      primary: [0.169, 0.067, 0.082],
      secondary: [0.82, 0.286, 0.212],
      accent: [0.929, 0.627, 0.322],
    },
  },
  {
    id: "cobalt",
    label_en: "COBALT",
    label_zh: "靛蓝潮汐",
    subtitle: "R&B · 节奏布鲁斯 · 深潜低频",
    primary_hex: "#0E1A30",
    secondary_hex: "#326BC2",
    accent_hex: "#A3CAF0",
    colors: {
      primary: [0.055, 0.102, 0.188],
      secondary: [0.196, 0.42, 0.761],
      accent: [0.639, 0.792, 0.941],
    },
  },
  {
    id: "alabaster",
    label_en: "ALABASTER",
    label_zh: "素白回响",
    subtitle: "人声清唱 · 室内乐 · 明澈原声",
    primary_hex: "#151518",
    secondary_hex: "#6F6A62",
    accent_hex: "#DDD4C5",
    colors: {
      primary: [0.082, 0.082, 0.094],
      secondary: [0.435, 0.416, 0.384],
      accent: [0.867, 0.831, 0.773],
    },
  },
];

export function paletteForMood(id: MoodId | undefined | null): MoodPalette {
  return DEFAULT_PALETTES.find((p) => p.id === id) ?? DEFAULT_PALETTES[0];
}

export function rgbToCss(rgb: [number, number, number], alpha = 1): string {
  const r = Math.round(Math.max(0, Math.min(1, rgb[0])) * 255);
  const g = Math.round(Math.max(0, Math.min(1, rgb[1])) * 255);
  const b = Math.round(Math.max(0, Math.min(1, rgb[2])) * 255);
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "00:00";
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const INITIAL_COLORS: PaletteColors = DEFAULT_PALETTES[0].colors;
