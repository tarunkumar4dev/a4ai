# a4ai design system

One visual language for the public site and the dashboards. The landing page is the source of truth; every value
below is taken from it (`docs/design-audit/README.md` §2 lists where each one is used).

- **Tokens:** `src/styles/tokens.css` (CSS custom properties, imported first in `main.tsx` and `linkMain.tsx`).
- **Tailwind:** `tailwind.config.ts` reads the same variables, so a class and a CSS rule can't disagree.
- **Components:** `src/components/ui/ds/` — `import { Button, Card, … } from "@/components/ui/ds"`. Built on the
  Radix primitives the repo already uses (shadcn/ui). The shadcn files in `src/components/ui/*.tsx` keep their old
  look (purple primary) until each screen moves over; new work uses `ds`.
- **Guards:** `src/components/ui/ds/ds.test.ts` fails if Tailwind reads a variable tokens.css doesn't define, if the
  spacing tokens leave Tailwind's 4 px scale, if a DS component contains a hex/rgb colour or a px font size, or if a
  token text colour drops below WCAG AA.
- The landing page (Navbar, Footer, LandingHero, LandingPage, PageShell) is on the tokens too; the move was checked
  pixel-for-pixel (landing, pricing, about, student dashboard: 0 px different).

## Tokens

All sizes are rem, so Settings → Font size (root 87.5 / 100 / 112.5 %) scales the whole UI.

### Colour

| Token | Light | Tailwind | Use |
|---|---|---|---|
| `--color-bg` | `#F7F8FA` | `bg-canvas` | App canvas (landing alternate sections) |
| `--color-surface` | `#FFFFFF` | `bg-surface` | Cards, sidebar, top bar |
| `--color-surface-raised` | `#FFFFFF` | `bg-surface-raised` | Menus, modals (+ `shadow-ds-lg`) |
| `--color-surface-hover` | `#F7F8FA` | `bg-surface-hover` | Row / item hover |
| `--color-border` | `#E5E7EB` | `border-line` | Hairline around every card |
| `--color-border-subtle` | `#F1F3F5` | `border-line-subtle` | Dividers inside a card |
| `--color-border-strong` | `#D1D5DB` | `border-line-strong` | Hover border |
| `--color-text` | `#1B1B1B` | `text-ink` | Text, 17.2:1 |
| `--color-text-secondary` | `#5D6570` | `text-ink-secondary` | Secondary text, 5.9:1 |
| `--color-text-muted` | `#6B7280` | `text-ink-muted` | Meta, timestamps, 4.8:1 |
| `--color-text-faint` | `#9CA3AF` | `text-ink-faint` | Chevrons / decorative icons only (2.5:1) |
| `--color-primary` / `-hover` | `#111111` / `#222222` | `bg-cta` / `hover:bg-cta-hover` | Primary buttons |
| `--color-on-primary` | `#FFFFFF` | `text-cta-fg` | Text on primary |
| `--color-accent` | `#F95D6A` | `bg-coral`, `text-coral` | Active indicator, highlights — **not small text** (3.1:1) |
| `--color-accent-strong` | `#D93F4D` | `text-coral-strong` | Icons, large text |
| `--color-accent-subtle` | `#FFF1EC` | `bg-coral-subtle` | Active nav item, accent badge (ink text) |
| `--color-success` / `-subtle` | `#047857` / `#E8F6F1` | `text-status-success` / `bg-status-success-subtle` | Saved, paid, present |
| `--color-warning` / `-subtle` | `#B45309` / `#FFF7E0` | `…-warning` | Due soon, needs review |
| `--color-danger` / `-subtle` | `#B91C1C` / `#FEF2F2` | `…-danger` | Errors, overdue, delete (not on the landing page — it has no error state) |
| `--color-info` / `-subtle` | `#6019C5` / `#F0EDFF` | `…-info` | Neutral category (assignment, draft type) |
| `--color-focus` | `#111111` | `ring-focus` | 2 px focus ring + 2 px offset |
| `--color-overlay` | `rgba(17,17,17,.4)` | `bg-[color:var(--color-overlay)]` | Modal / drawer backdrop |

Dark values exist only inside `.dashboard-root.dark` (the teacher dashboard's dark mode). Never write a bare `.dark`
override: ThemeContext can leave `.dark` on `<html>`, and the landing page has no dark theme.

Token colours are plain `var()` colours: Tailwind opacity modifiers (`bg-ink/50`) are not generated — use the
`-subtle` tokens.

### Type

| Token | Size / line height | Tailwind | Use |
|---|---|---|---|
| `--font-sans` | Plus Jakarta Sans → Noto Sans Devanagari → system | `font-ui` | All dashboard text; Hindi names and messages render in Noto |
| `--font-display` | = `--font-sans` | `font-halenoir` | Page titles (the landing headline face) |
| `--text-xs` | 12 / 16 | `text-ds-xs` | Badges, meta |
| `--text-sm` | 13 / 20 | `text-ds-sm` | Secondary lines, labels |
| `--text-base` | 14 / 20 | `text-ds-base` | Body, buttons, nav |
| `--text-md` | 15 / 22 | `text-ds-md` | Emphasised body, tile titles (landing nav size) |
| `--text-lg` | 16 / 24 | `text-ds-lg` | Card titles, top bar title |
| `--text-xl` | 18 / 26 | `text-ds-xl` | Section titles, wordmark |
| `--text-2xl` | 20 / 28 | `text-ds-2xl` | Stat numbers, page title on phones |
| `--text-3xl` | 24 / 32 | `text-ds-3xl` | Page title |
| `--tracking-tight` | −0.02em | `tracking-ds-tight` | Headings and numbers |

Weights: 400 body, 500 nav and labels, 600 buttons and titles, 700 page titles and numbers. No 800/900 in the app.

### Space, radius, shadow, motion

| Token | Value | Tailwind |
|---|---|---|
| `--space-1 … --space-12` | 4 px steps (0.25 – 3 rem) | Tailwind's own `p-1 … p-12` (identical scale, test-enforced) |
| `--radius-sm` | 8 px | `rounded-ds-sm` — small buttons, nav items |
| `--radius-md` | 12 px | `rounded-ds-md` — buttons, inputs, icon chips |
| `--radius-lg` | 16 px | `rounded-ds-lg` — cards, modals |
| `--radius-full` | 9999 px | `rounded-ds-full` — badges, avatars |
| `--shadow-sm` | `0 1px 2px rgba(17,17,17,.04)` | `shadow-ds-sm` |
| `--shadow-md` | `0 10px 30px rgba(17,17,17,.08)` | `shadow-ds-md` — raised previews |
| `--shadow-lg` | landing dropdown shadow | `shadow-ds-lg` — menus, modals, drawer |
| `--duration-fast` / `-normal` | 120 / 200 ms (0 under reduced motion) | `duration-fast` / `duration-normal` |
| `--ease-standard` | `cubic-bezier(.2,0,0,1)` | `ease-standard` |
| `--topbar-height` | 4 rem (landing navbar) | — |
| `--sidebar-width` / `-collapsed` | 15 rem / 4.5 rem | — |

`src/styles/lite.css` zeroes transitions and animations in the whole app (Play Store WebView); design for the final
state, not for motion.

## Components

### AppShell, Sidebar, TopBar, AppMain, AppContent

```tsx
<AppShell dark={dark}>
  <Sidebar
    items={[{ id: "dashboard", label: "Dashboard", icon: LayoutGrid }, …]}
    activeId={tab} onSelect={setTab}
    mobileOpen={menuOpen} onMobileOpenChange={setMenuOpen}
    onBrandClick={() => setTab("dashboard")}
    footer={(collapsed) => collapsed ? null : <PlanCard />}
  />
  <AppMain topbar={<TopBar title="Attendance" context="Green Valley School" onMenuClick={() => setMenuOpen(true)} actions={…} />}>
    <AppContent>…</AppContent>
  </AppMain>
</AppShell>
```

- `AppShell` renders `.dashboard-root` — the portal target of every modal. It has no transform; the phone sidebar
  is a Radix dialog mounted only while open. Includes a "Skip to main content" link.
- `Sidebar`: 240 px, collapsible to a 72 px icon rail on desktop (saved in `localStorage`, `storageKey`); a drawer
  below 1024 px (focus trapped, Esc closes). Active item: peach background, ink text, 3 px coral bar, coral icon.
- `TopBar`: 64 px (56 on phones), white, hairline border — the landing navbar. `title` is plain text, not a heading
  (the screen keeps its own `h1`/`h2`), `context` a muted line next to it, `actions` on the right
  (`topBarIconButton` class for 36 px icon buttons). It sits outside `<main>`, so it never scrolls away.
- `AppMain`: `<main id="main-content">` is the scroll container. `AppContent`: 1200 px column, landing gutters,
  bottom room for the floating help button.

### Button

| Prop | Values | Default |
|---|---|---|
| `variant` | `primary` (black) · `secondary` (white, hairline) · `ghost` · `danger` | `primary` |
| `size` | `sm` (36 px) · `md` (40 px); +4 px on touch screens | `md` |
| `loading` | spinner + disabled + `aria-busy` | `false` |
| `asChild` | render the child (e.g. `<Link>`) with the button look | `false` |
| `block` | full width | `false` |

```tsx
<Button onClick={save} loading={saving}>Save</Button>
<Button variant="secondary" size="sm" asChild><Link to="/dashboard?tab=tests">View all</Link></Button>
```
`buttonClass({ variant, size })` returns the classes for elements that can't be a `Button`.

### Card, CardHeader

```tsx
<Card as="section" aria-labelledby="recent">
  <CardHeader id="recent" title="Recent tests" description="Your last three papers" action={<Button variant="ghost" size="sm">View all</Button>} />
</Card>
```
`padding`: `none` · `sm` (16 px) · `md` (16 → 24 px, default).

### StatTile

```tsx
<StatTile label="Tests this month" value={count} hint="Free plan: 10 a month" />
<StatTile label="Attendance" value="92%" trend={{ direction: "up", text: "+3 pts vs last week" }} />
```
Number first, label below. `value={null}` shows "—". No per-tile colour; the trend arrow is the only colour.

### ActionTile

```tsx
<ActionTile primary icon={FilePlus2} title="Create a test paper" description="Pick chapters and marks" onClick={…} />
```
A task starter for a home screen: 2 × 2 on phones (description hidden), one row of four on desktop; at most one primary.

### PageHeader

```tsx
<PageHeader title="Fees" description="Record payments and send reminders." actions={<Button>Record payment</Button>} />
```
`h1` in the display face, one line of description, actions on the right (below on phones). A `<div>`, not a
`<header>` (the attendance sheet looks for the first `<header>` inside `<main>`).

### DataTable

```tsx
<DataTable caption="Students" rows={students} getRowId={(s) => s.id}
  columns={[{ key: "name", header: "Name", cell: (s) => s.name }, { key: "roll", header: "Roll no.", cell: (s) => s.roll_no, align: "right" }]}
  onRowClick={open} loading={isLoading} empty={<EmptyState title="No students yet" />} />
```
Sticky header, row hover, keyboard-activatable rows, skeleton while loading. Phones: stacked items (first column
as title, the rest as label/value lines; `hideOnMobile` drops a column); `mobile="scroll"` keeps the table.

### Tabs

Radix tabs (`Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`). Active tab: ink text + 2 px coral underline (the
landing navbar's active link).

### Modal

```tsx
<Modal open={open} onOpenChange={setOpen} title="Remove this test?" description="It disappears from My tests."
  footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button variant="danger" onClick={remove}>Remove</Button></>} />
```
Radix dialog: focus trap, Esc, focus return, labelled by its title. Bottom sheet on phones, centred above 640 px.
Portals into `.dashboard-root` (`portalHost()`), z-index 250 (above header 150 and sidebar 200).

### Menu, Popover

`Menu` + `MenuTrigger` + `MenuContent` + `MenuItem` / `MenuCheckboxItem` / `MenuRadioGroup` + `MenuRadioItem` /
`MenuLabel` / `MenuSeparator` (Radix dropdown: arrows, type-ahead, Esc). `Popover` + `PopoverTrigger` +
`PopoverContent` for free content. Both portal into `.dashboard-root`.

### Field, Input, Select, Textarea

```tsx
<Field label="Student name" hint="As on the register" error={errors.name}>
  <Input value={name} onChange={…} />
</Field>
```
`Field` gives the control its `id`, `aria-describedby`, `aria-invalid`, `required`. `Select` is the native select
(the phone's own picker). 40 px tall, 44 px on touch.

### Badge

`tone`: `neutral` · `success` · `warning` · `danger` · `info` · `accent` (peach + ink text). Text in sentence case.

### EmptyState, Skeleton

```tsx
<EmptyState title="No tests yet." action={<Button size="sm">Create a test paper</Button>} />
<SkeletonList rows={3} />
```
One plain line (optional second), one action, no illustration. `SkeletonList` announces "Loading…" to screen readers.

## Do / don't

Drawn from the audit's "AI-generated" tells (`docs/design-audit/README.md` §4).

| Do | Don't |
|---|---|
| Black `primary` for the one main action on a screen | Purple, indigo or blue buttons; gradient buttons |
| Coral as a small accent: active nav bar, underline, an icon | Coral (or any colour) as small text; a second orange (`#FF7043`, `#FF6B35`) |
| Flat cards: white, 16 px radius, hairline border | 32–48 px radii, neumorphic inset shadows, glass blur, hover lift |
| One colour for every stat tile | A different random colour per tile or per badge |
| Real numbers, or "—" when unknown | Placeholder stats ("156 students +12%"), permanent unread dots, fake notifications |
| lucide icons, stroke 2, 16 / 18 / 20 px | Emoji as icons; hand-drawn SVGs at stroke 2.5; an icon in a coloured circle on every row |
| Sentence case: "Check answer sheets", "Recent tests" | Title Case Everywhere, ALL CAPS badges, hype ("Magical", "Superpowers", 🚀) |
| Say what the screen is for in one line | "Here's what's happening…" when nothing is shown |
| Weights 400–700 | `font-black` (900) for ordinary headings |
| Token classes (`text-ink`, `bg-surface`, `rounded-ds-lg`) | Hex values (`text-[#1B1B1B]`) and px font sizes in components |
| Plus Jakarta Sans from `/fonts` (self-hosted) | Google Fonts `@import`, Inter, DM Sans |
| Portal floating layers into `.dashboard-root` | A `transform` on any ancestor of a modal |
