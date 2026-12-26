// Dashboard groups: Teach = the accent (colour picker), Students = blue, Tools = amber. A group keeps its colour in
// the sidebar icon, the Home tile, the page header and empty states (docs/design-system.md → "Groups").
export type NavGroup = "teach" | "students" | "tools";

/** Icon colour of a group (text class) */
export const GROUP_ICON: Record<NavGroup, string> = {
  teach: "text-brand-strong",
  students: "text-students-strong",
  tools: "text-tools-strong",
};

/** Soft background + matching text of a group */
export const GROUP_TINT: Record<NavGroup, string> = {
  teach: "bg-brand-soft text-brand-strong",
  students: "bg-students-soft text-students-strong",
  tools: "bg-tools-soft text-tools-strong",
};
