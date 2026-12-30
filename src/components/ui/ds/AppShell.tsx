// Dashboard frame: sidebar + top bar + scrolling content, in the landing navbar's visual language
// (white bar, hairline border, 64 px height, logo + "a4ai", coral 2 px active mark, lucide icons).
//
//   <AppShell dark={dark}>
//     <Sidebar items={…} activeId={tab} onSelect={setTab} mobileOpen={open} onMobileOpenChange={setOpen} />
//     <AppMain topbar={<TopBar title="Attendance" onMenuClick={() => setOpen(true)} actions={…} />}>
//       <AppContent>…</AppContent>
//     </AppMain>
//   </AppShell>
//
// AppShell's root IS .dashboard-root — the portal target of every modal (Fees, analytics drawer, DS Modal/Menu).
// Nothing between it and a modal may carry a CSS transform (a transform makes position: fixed relative to that
// element). The phone sidebar is a Radix dialog mounted only while open, so the shell itself has no transform.
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Home, Menu as MenuIcon, PanelLeftClose, PanelLeftOpen, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { LAYER_Z, portalHost } from "./portal";
import { GROUP_ICON, type NavGroup } from "./groups";

/* ───────────────────────── Root ───────────────────────── */

export interface AppShellProps {
  children: ReactNode;
  /** Dashboard dark mode: puts .dark on the root, which switches the tokens (tokens.css) */
  dark?: boolean;
  /** Colour picker key (src/lib/teacherAccent.ts) → data-accent; omitted / "coral" = the default coral */
  accent?: string;
  className?: string;
  style?: CSSProperties;
}

export function AppShell({ children, dark = false, accent, className, style }: AppShellProps) {
  return (
    <div
      data-app-shell=""
      data-accent={accent && accent !== "coral" ? accent : undefined}
      className={cn("dashboard-root flex h-[100dvh] w-full overflow-hidden bg-canvas font-ui text-ink antialiased", dark && "dark", className)}
      style={style}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[300] focus:rounded-ds-md focus:bg-cta focus:px-4 focus:py-2 focus:text-ds-base focus:font-semibold focus:text-cta-fg focus:outline-none focus:ring-2 focus:ring-brand"
      >
        Skip to main content
      </a>
      {children}
    </div>
  );
}

/* ───────────────────────── Sidebar ───────────────────────── */

export interface ShellNavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: string;
  group?: NavGroup;
}


export interface SidebarProps {
  items: ShellNavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
  /** logo click (e.g. back to the home tab) */
  onBrandClick?: () => void;
  /** bottom of the sidebar (plan, help); gets the collapsed state */
  footer?: (collapsed: boolean) => ReactNode;
  /** aria-label of the <nav> */
  label?: string;
  /** localStorage key of the desktop collapsed state */
  storageKey?: string;
  /** text shown in the header instead of the home icon + "Home" */
  brandLabel?: string;
}

function readCollapsed(key: string) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}

export function Sidebar({
  items, activeId, onSelect, mobileOpen, onMobileOpenChange, onBrandClick, footer, label = "Main", storageKey = "a4ai_sidebar_collapsed", brandLabel,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState(() => readCollapsed(storageKey));
  useEffect(() => {
    try { localStorage.setItem(storageKey, collapsed ? "1" : "0"); } catch { /* private mode: this visit only */ }
  }, [collapsed, storageKey]);

  return (
    <>
      <aside
        className="hidden shrink-0 flex-col border-r border-line bg-surface lg:flex"
        style={{ width: collapsed ? "var(--sidebar-width-collapsed)" : "var(--sidebar-width)" }}
      >
        <SidebarBody
          items={items} activeId={activeId} onSelect={onSelect} onBrandClick={onBrandClick}
          footer={footer} label={label} collapsed={collapsed} brandLabel={brandLabel}
          collapseButton={
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={cn(
                "flex h-9 w-full items-center gap-3 rounded-ds-sm px-3 text-ds-sm font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
                collapsed && "justify-center px-0",
              )}
            >
              {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" aria-hidden="true" /> : <PanelLeftClose className="h-[18px] w-[18px]" aria-hidden="true" />}
              {!collapsed && <span>Collapse</span>}
            </button>
          }
        />
      </aside>

      <Dialog.Root open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <Dialog.Portal container={portalHost()}>
          <Dialog.Overlay className={cn("fixed inset-0 bg-[color:var(--color-overlay)] lg:hidden", LAYER_Z)} />
          <Dialog.Content
            className={cn("fixed inset-y-0 left-0 flex w-[min(18rem,85vw)] flex-col border-r border-line bg-surface text-ink font-ui shadow-ds-lg focus-visible:outline-none lg:hidden", LAYER_Z)}
          >
            <Dialog.Title className="sr-only">Menu</Dialog.Title>
            <Dialog.Description className="sr-only">Go to a section of the dashboard</Dialog.Description>
            <SidebarBody
              items={items}
              activeId={activeId}
              onSelect={(id) => { onSelect(id); onMobileOpenChange(false); }}
              onBrandClick={onBrandClick ? () => { onBrandClick(); onMobileOpenChange(false); } : undefined}
              footer={footer}
              label={label}
              brandLabel={brandLabel}
              collapsed={false}
              closeButton={
                <Dialog.Close
                  aria-label="Close menu"
                  className="grid h-10 w-10 place-items-center rounded-ds-sm text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </Dialog.Close>
              }
            />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function SidebarBody({
  items, activeId, onSelect, onBrandClick, footer, label, brandLabel, collapsed, collapseButton, closeButton,
}: {
  items: ShellNavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  onBrandClick?: () => void;
  footer?: (collapsed: boolean) => ReactNode;
  label: string;
  collapsed: boolean;
  collapseButton?: ReactNode;
  closeButton?: ReactNode;
  brandLabel?: string;
}) {
  const brand = brandLabel && !collapsed ? (
    <span className="truncate text-ds-xl font-bold tracking-ds-tight text-ink">{brandLabel}</span>
  ) : (
    <>
      <Home aria-hidden="true" className="h-5 w-5 shrink-0 text-ink" />
      {!collapsed && <span className="text-ds-xl font-bold tracking-ds-tight text-ink">Home</span>}
    </>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={cn("flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line px-3 lg:h-[var(--topbar-height)]", collapsed && "justify-center px-0")}>
        {onBrandClick ? (
          <button
            type="button"
            onClick={onBrandClick}
            aria-label="a4ai, go to dashboard home"
            className="flex items-center gap-2.5 rounded-ds-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {brand}
          </button>
        ) : (
          <span className="flex items-center gap-2.5">{brand}</span>
        )}
        {closeButton}
      </div>

      <nav aria-label={label} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <ul className="space-y-0.5">
          {items.map((item) => {
            const active = item.id === activeId;
            const Icon = item.icon;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-current={active ? "page" : undefined}
                  title={collapsed ? item.label : undefined}
                  className={cn(
                    "relative flex h-10 w-full items-center gap-3 rounded-ds-sm px-3 text-left text-ds-base [@media(pointer:coarse)]:h-11",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
                    active
                      ? "bg-brand-soft font-semibold text-brand-strong before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-brand"
                      : "font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink",
                    collapsed && "justify-center px-0",
                  )}
                >
                  <Icon className={cn("h-[18px] w-[18px] shrink-0", active ? "text-brand-strong" : item.group ? GROUP_ICON[item.group] : "text-current")} aria-hidden="true" />
                  <span className={cn("min-w-0 flex-1 truncate", collapsed && "sr-only")}>{item.label}</span>
                  {item.badge && !collapsed && (
                    <span className="rounded-ds-full bg-brand-soft px-1.5 py-0.5 text-ds-xs font-semibold text-brand-strong">{item.badge}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {(footer || collapseButton) && (
        <div className="shrink-0 space-y-2 border-t border-line px-3 py-3">
          {footer?.(collapsed)}
          {collapseButton}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Top bar + content ───────────────────────── */

export interface TopBarProps {
  /** Name of the current section (plain text, not a heading: the screen keeps its own h1/h2) */
  title: ReactNode;
  /** Small context next to the title, e.g. the institute name */
  context?: ReactNode;
  /** Shows the menu button below 1024 px */
  onMenuClick?: () => void;
  menuOpen?: boolean;
  /** Right side: search, notifications, profile */
  actions?: ReactNode;
  /** Optional row under the bar (e.g. the phone search field) */
  children?: ReactNode;
}

// A <header> outside <main>: it never scrolls away, needs no sticky/blur, and TeacherAttendanceView's
// "first <header> inside <main>" lookup doesn't find it (its sheet bar sticks at the top of <main>).
export function TopBar({ title, context, onMenuClick, menuOpen, actions, children }: TopBarProps) {
  return (
    <header className="shrink-0 border-b border-line bg-surface">
      <div className="flex h-10 items-center gap-2 px-3 sm:px-4 lg:h-[var(--topbar-height)] lg:px-5">
        {onMenuClick && (
          <button
            type="button"
            onClick={onMenuClick}
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-ds-sm text-ink hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus lg:hidden"
          >
            <MenuIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <p className="truncate text-ds-lg font-semibold tracking-ds-tight text-ink">{title}</p>
          {context && <p className="hidden truncate text-ds-sm text-ink-muted md:block">{context}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1 sm:gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

export function AppMain({ topbar, children, className }: { topbar?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {topbar}
      <main id="main-content" tabIndex={-1} className={cn("relative min-h-0 flex-1 overflow-y-auto focus:outline-none", className)}>
        {children}
      </main>
    </div>
  );
}

/** Content column: the landing page's 1200 px container and gutters; bottom room for the floating help button */
export function AppContent({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-[75rem] px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pt-8", className)}>{children}</div>;
}

/** Square icon button for the top bar (36 px, 40 px on touch) */
export const topBarIconButton =
  "relative grid h-9 w-9 place-items-center rounded-ds-sm border border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10";
