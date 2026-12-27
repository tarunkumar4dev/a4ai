export type ShowcaseTheme =
  | "coral"
  | "orange"
  | "green"
  | "lavender"
  | "aqua"
  | "magenta"
  | "butter"
  | "pink";

// Soft two-stop gradients (light top-left → a little deeper bottom-right), like
// Toddle's feature panels. `accent` colours the dot and check icons.
export const THEMES: Record<ShowcaseTheme, { from: string; to: string; accent: string }> = {
  coral: { from: "#FFEDEF", to: "#FFD3D9", accent: "#D93F4D" },
  orange: { from: "#FFF1E3", to: "#FFD9B5", accent: "#C2410C" },
  green: { from: "#EEF7D6", to: "#D2E9A0", accent: "#4D7C0F" },
  lavender: { from: "#EFEDFF", to: "#D6D1FF", accent: "#5B4BC4" },
  aqua: { from: "#E4F8F3", to: "#BDEBDF", accent: "#047857" },
  magenta: { from: "#FBEAF5", to: "#F2CDE6", accent: "#A21C7A" },
  butter: { from: "#FFF7D9", to: "#FFE6A3", accent: "#9A6B00" },
  pink: { from: "#FFEAF1", to: "#FFCCDD", accent: "#BE185D" },
};
