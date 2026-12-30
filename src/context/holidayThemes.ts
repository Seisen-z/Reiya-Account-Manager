import type { Theme } from "./ThemeContext";

interface Palette {
  bg: string;
  surface: string;
  raised: string;
  elevated: string;
  accent: string;
  hover: string;
  secondary: string;
  text: string;
  muted: string;
  quiet: string;
}

function holiday(id: string, name: string, description: string, icon: string, p: Palette): Theme {
  const hex = p.accent.slice(1);
  const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)).join(",");
  return {
    id,
    name,
    description,
    seasonal: true,
    seasonalIcon: icon,
    category: "dark",
    previewBg: p.bg,
    previewAccent: p.accent,
    vars: {
      "--bg": p.bg,
      "--surface": p.surface,
      "--surface-2": p.raised,
      "--surface-3": p.elevated,
      "--accent": p.accent,
      "--accent-hover": p.hover,
      "--accent-2": p.secondary,
      "--accent-text": p.bg,
      "--t1": p.text,
      "--t2": p.muted,
      "--t3": p.quiet,
      "--green": "#34D399",
      "--amber": "#FBBF24",
      "--red": "#F87171",
      "--border": `rgba(${rgb}, 0.12)`,
      "--control-border": `rgba(${rgb}, 0.24)`,
    },
  };
}

export const HOLIDAY_THEMES: Theme[] = [
  holiday("new-year", "New Year", "Deep midnight navy, champagne gold & subtle starlight", "\u2726", {
    bg: "#090f1d",
    surface: "#0e1628",
    raised: "#141f36",
    elevated: "#1b2844",
    accent: "#e5c165",
    hover: "#f1d483",
    secondary: "#7da8ff",
    text: "#eef3ff",
    muted: "#9aa9c6",
    quiet: "#657699",
  }),
  holiday("halloween", "Halloween", "Deep obsidian charcoal, warm pumpkin amber & soft mist", "\u{1f383}", {
    bg: "#0c0a09",
    surface: "#14110f",
    raised: "#1c1714",
    elevated: "#261f1a",
    accent: "#fb923c",
    hover: "#fdba74",
    secondary: "#a3e635",
    text: "#faf4ef",
    muted: "#b5a395",
    quiet: "#7a6a5e",
  }),
  holiday("valentine", "Valentine", "Deep velvet plum, soft rose & warm blush glow", "\u2665", {
    bg: "#12090e",
    surface: "#1b0e15",
    raised: "#25141d",
    elevated: "#301a26",
    accent: "#f472b6",
    hover: "#f9a8d4",
    secondary: "#fda4af",
    text: "#fdf2f8",
    muted: "#c49db2",
    quiet: "#876177",
  }),
  holiday("lunar-new-year", "Lunar New Year", "Deep crimson lacquer, lantern gold & warm ivory", "\u{1f3ee}", {
    bg: "#130908",
    surface: "#1d0f0d",
    raised: "#281512",
    elevated: "#341c18",
    accent: "#f5c45e",
    hover: "#fad789",
    secondary: "#f87171",
    text: "#fef6ee",
    muted: "#c9a89a",
    quiet: "#8d6d60",
  }),
  holiday("st-patrick", "St. Patrick's Day", "Deep pine emerald, fresh shamrock & soft gold", "\u2618", {
    bg: "#07110b",
    surface: "#0c1b12",
    raised: "#12261a",
    elevated: "#183222",
    accent: "#4ade80",
    hover: "#86efac",
    secondary: "#facc15",
    text: "#eefbf2",
    muted: "#8fb89d",
    quiet: "#587d65",
  }),
  holiday("easter", "Easter", "Deep spring slate-teal, buttercream gold & soft mint", "\u{1f95a}", {
    bg: "#091314",
    surface: "#0f1e20",
    raised: "#162a2c",
    elevated: "#1e3639",
    accent: "#f3d27a",
    hover: "#fae2a0",
    secondary: "#6ee7b7",
    text: "#f2fbfa",
    muted: "#95b8b4",
    quiet: "#5f827e",
  }),
  holiday("earth-day", "Earth Day", "Deep abyssal ocean, fresh aqua & sky highlights", "\u{1f33f}", {
    bg: "#071117",
    surface: "#0c1a22",
    raised: "#12242f",
    elevated: "#19303e",
    accent: "#5eead4",
    hover: "#99f6e4",
    secondary: "#60a5fa",
    text: "#eef9fc",
    muted: "#8eb0be",
    quiet: "#577785",
  }),
  holiday("christmas", "Christmas", "Deep winter evergreen, soft frost coral & warm gold", "\u2744", {
    bg: "#08120e",
    surface: "#0e1d17",
    raised: "#152820",
    elevated: "#1c342a",
    accent: "#f87171",
    hover: "#fca5a5",
    secondary: "#e9c46a",
    text: "#f3faf6",
    muted: "#9cb5a8",
    quiet: "#647d70",
  }),
];
