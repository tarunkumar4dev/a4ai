// tones.ts — colours of the four cost groups on the custom plan builder.
import type { CSSProperties } from "react";
import type { GroupId } from "@/lib/pricing/customPlan";

/** One colour per cost group, the same on its slider and in the cost bar (checked for colour-blind readers). */
export const TONE: Record<GroupId, string> = { papers: "#F95D6A", sheets: "#5B4BC4", agent: "#E3A008", addons: "#0891B2" };
/** Icon tiles: the landing page's soft gradients. */
export const TILE: Record<GroupId, CSSProperties> = {
  papers: { background: "linear-gradient(135deg,#FFEDEF,#FFD3D9)", color: "#D93F4D" },
  sheets: { background: "linear-gradient(135deg,#EFEDFF,#D6D1FF)", color: "#5B4BC4" },
  agent: { background: "linear-gradient(135deg,#FFF7D9,#FFE6A3)", color: "#9A6B00" },
  addons: { background: "linear-gradient(135deg,#E3F6FB,#BFE8F3)", color: "#0E7490" },
};
