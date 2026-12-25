// Where floating layers (Modal, Menu, Popover, the mobile sidebar) mount: inside .dashboard-root, so a
// dashboard's dark mode applies to them, and never under an element with a transform (that would break
// position: fixed — the Fees modals bug). Falls back to <body> outside a dashboard.
export function portalHost(): HTMLElement | undefined {
  if (typeof document === "undefined") return undefined;
  return (document.querySelector(".dashboard-root") as HTMLElement | null) ?? document.body;
}

/** z-index of floating layers: above the dashboard header (150) and sidebar (200), like the Fees modals (250).
 *  The floating mic and help bubble sit at 45 (below every modal, menu and bottom action bar). */
export const LAYER_Z = "z-[250]";
/** menus and popovers open from inside modals too, so one step above them */
export const MENU_Z = "z-[260]";
