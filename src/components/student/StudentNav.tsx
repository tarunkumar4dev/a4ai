// Top navigation for the student experience (dashboard, contests, practice, rewards): logo, the destinations that
// exist, coins (only a balance read from the database), account menu. Phones: a menu button instead of the link
// row. The only sticky element on these pages. Teachers who open /contests get their own short list.
import { Link, NavLink, useNavigate } from "react-router-dom";
import { Bookmark, ChevronDown, Home, LayoutDashboard, LogOut, Menu, Settings, Target, TrendingUp, UserRound } from "lucide-react";
import { GoldCoin } from "@/components/student/GoldCoin";
import { UserAvatar } from "@/components/UserAvatar";
import { supabase } from "@/lib/supabaseClient";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FontSizeMenu } from "@/components/FontSizeMenu";
import { FOCUS_RING } from "./ui";
import { cn } from "@/lib/utils";

type NavItem = { to: string; label: string; end?: boolean };

export function studentNavItems(home: string, isStudent: boolean): NavItem[] {
  return isStudent
    ? [
        { to: home, label: "Dashboard", end: true },
        { to: "/practice", label: "Practice" },
        { to: "/progress", label: "Progress" },
        { to: "/revisit", label: "Revisit" },
        { to: "/contests", label: "Contests", end: true },
        { to: "/leaderboard", label: "Leaderboard" },
        { to: "/dashboard/flashcards", label: "Flashcards" },
        { to: "/notes", label: "Notes" },
        { to: "/rewards", label: "Rewards" },
      ]
    : [
        { to: home, label: "Dashboard", end: true },
        { to: "/contests", label: "Contests", end: true },
        { to: "/contests/mine", label: "My contests" },
        { to: "/leaderboard", label: "Leaderboard" },
        { to: "/rewards", label: "Rewards" },
      ];
}

export function StudentMobileBottomNav({ home }: { home: string }) {
  const dockItems = [
    { to: home, label: "Home", Icon: Home, end: true },
    { to: "/practice", label: "Practice", Icon: Target, end: false },
    { to: "/progress", label: "Progress", Icon: TrendingUp, end: false },
    { to: "/revisit", label: "Revisit", Icon: Bookmark, end: false },
    { to: "/settings", label: "Profile", Icon: UserRound, end: false },
  ];
  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="student-mobile-bottom-nav"
      className="fixed bottom-0 inset-x-0 z-40 border-t border-[#E5E7EB] bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85 pb-[env(safe-area-inset-bottom)] lg:hidden dark:border-[#2A3446] dark:bg-[#171D2B]/95"
    >
      <div className="mx-auto grid h-16 max-w-lg grid-cols-5">
        {dockItems.map(({ to, label, Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                "flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors",
                isActive ? "text-[#D93F4D]" : "text-[#5D6570] hover:text-[#1B1B1B]",
                FOCUS_RING,
              )
            }
          >
            {({ isActive }) => (
              <>
                <span
                  className={cn(
                    "grid h-7 w-10 place-items-center rounded-full transition-colors",
                    isActive ? "bg-[#FFF1EC] text-[#D93F4D]" : "text-current",
                  )}
                >
                  <Icon size={18} strokeWidth={isActive ? 2.25 : 1.9} aria-hidden />
                </span>
                <span className="leading-none">{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

export function StudentNav({ home, isStudent, name, email, avatarUrl, balance }: {
  home: string; isStudent: boolean; name: string; email: string | null; avatarUrl?: string | null; balance: number | null;
}) {
  const navigate = useNavigate();
  const items = studentNavItems(home, isStudent);
  const signOut = async () => {
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    navigate("/login", { replace: true });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#E5E7EB] bg-white pt-[env(safe-area-inset-top)] dark:border-[#2A3446] dark:bg-[#171D2B]">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-2 px-4 lg:px-6">
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Open menu" className={cn("grid h-11 w-11 place-items-center rounded-lg text-[#1B1B1B] hover:bg-[#F5F6F8] lg:hidden", FOCUS_RING)}>
            <Menu size={20} aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {items.map((it) => (
              <DropdownMenuItem key={it.to} onSelect={() => navigate(it.to)} className="h-11 text-[15px]">{it.label}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <Link to="/" aria-label="a4ai home" className={cn("flex shrink-0 items-center gap-2 rounded-lg pr-2", FOCUS_RING)}>
          <img src="/images/LOGO.png" alt="" width={28} height={28} className="h-7 w-7 object-contain"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
          <span className="font-halenoir text-[17px] font-extrabold tracking-tight text-[#1B1B1B]">a4ai</span>
        </Link>

        <nav aria-label="Main" className="ml-2 xl:ml-4 hidden h-full items-stretch gap-0.5 xl:gap-1 lg:flex">
          {items.map((it) => (
            <NavLink key={it.to} to={it.to} end={it.end}
              className={({ isActive }) => cn(
                "relative inline-flex items-center whitespace-nowrap px-2 xl:px-3 text-[13px] xl:text-[14px] font-medium",
                isActive
                  ? "text-[#1B1B1B] after:absolute after:inset-x-2 xl:after:inset-x-3 after:bottom-0 after:h-[2px] after:rounded-full after:bg-[#A92532] dark:text-white"
                  : "text-[#5D6570] hover:text-[#1B1B1B] dark:text-[#94A3B8] dark:hover:text-white",
                FOCUS_RING,
              )}>
              {it.label}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <FontSizeMenu className="text-[#5D6570] hover:bg-[#F5F6F8] hover:text-[#1B1B1B]" />
          {balance != null && (
            <Link to="/rewards" aria-label={`${balance} coins — open rewards`}
              className={cn("inline-flex h-9 items-center gap-1.5 rounded-full border border-[#FCD34D] bg-[#FEFCE8] px-3 text-[13px] font-bold text-[#854D0E] hover:border-[#F59E0B] transition-colors", FOCUS_RING)}>
              <GoldCoin size="sm" /> <span className="tabular-nums">{balance.toLocaleString("en-IN")}</span>
            </Link>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger aria-label="Account menu" className={cn("flex items-center gap-1 rounded-full pl-0.5 pr-1.5", FOCUS_RING)}>
              <UserAvatar src={avatarUrl} name={name} email={email} alt={`${name || "Account"} avatar`} className="h-9 w-9" />
              <ChevronDown size={14} aria-hidden className="hidden text-[#5D6570] sm:block" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel className="font-normal">
                <p className="truncate text-[14px] font-semibold text-[#1B1B1B]">{name || "Your account"}</p>
                {email && <p className="truncate text-[12px] text-[#5D6570]">{email}</p>}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => navigate(home)} className="h-10 gap-2"><LayoutDashboard size={16} aria-hidden /> My dashboard</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => navigate("/settings")} className="h-10 gap-2"><Settings size={16} aria-hidden /> Settings</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={signOut} className="h-10 gap-2 text-[#A92532] focus:text-[#A92532]"><LogOut size={16} aria-hidden /> Sign out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
