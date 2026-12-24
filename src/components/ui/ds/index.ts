// a4ai design system: import from "@/components/ui/ds". Built on the Radix primitives the repo already uses
// (shadcn/ui); the shadcn files next to this folder keep their old look until each screen moves over.
// Docs: docs/design-system.md. Tokens: src/styles/tokens.css.
export { AppShell, Sidebar, TopBar, AppMain, AppContent, topBarIconButton } from "./AppShell";
export type { AppShellProps, ShellNavItem, SidebarProps, TopBarProps } from "./AppShell";
export { GROUP_ICON, GROUP_TINT } from "./groups";
export type { NavGroup } from "./groups";
export { Button, buttonClass } from "./Button";
export type { ButtonProps, ButtonVariant, ButtonSize } from "./Button";
export { Card, CardHeader } from "./Card";
export type { CardProps, CardHeaderProps, CardPadding } from "./Card";
export { StatTile } from "./StatTile";
export type { StatTileProps, StatTrend } from "./StatTile";
export { ActionTile } from "./ActionTile";
export type { ActionTileProps } from "./ActionTile";
export { PageHeader } from "./PageHeader";
export type { PageHeaderProps } from "./PageHeader";
export { DataTable } from "./DataTable";
export type { DataColumn, DataTableProps } from "./DataTable";
export { Tabs, TabsList, TabsTrigger, TabsContent } from "./Tabs";
export { Modal } from "./Modal";
export type { ModalProps, ModalSize } from "./Modal";
export {
  Menu, MenuTrigger, MenuContent, MenuItem, MenuCheckboxItem, MenuRadioGroup, MenuRadioItem, MenuGroup, MenuLabel, MenuSeparator,
  MenuSub, MenuSubTrigger, MenuSubContent,
  Popover, PopoverTrigger, PopoverContent,
} from "./Menu";
export { Field, Input, Select, Textarea } from "./Field";
export type { FieldProps } from "./Field";
export { Badge } from "./Badge";
export type { BadgeProps, BadgeTone } from "./Badge";
export { EmptyState } from "./EmptyState";
export type { EmptyStateProps } from "./EmptyState";
export { Skeleton, SkeletonList } from "./Skeleton";
export { portalHost, LAYER_Z, MENU_Z } from "./portal";
