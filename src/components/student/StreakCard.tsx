import { useId } from "react";
import { CheckCircle2, Clock } from "lucide-react";
import { StreakCalendarData, getStreakState } from "@/lib/streak";
import { StreakCalendar } from "@/components/student/StreakCalendar";
import { S } from "@/components/student/ui";
import { cn } from "@/lib/utils";

function FlameEmblem({ active }: { active: boolean }) {
  const uid = useId().replace(/:/g, "");
  return (
    <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={`flame-${uid}`} x1="6" y1="3" x2="22" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={active ? "#FDE047" : "#E2E8F0"} />
          <stop offset="48%" stopColor={active ? "#F97316" : "#CBD5E1"} />
          <stop offset="100%" stopColor={active ? "#DC2626" : "#94A3B8"} />
        </linearGradient>
      </defs>
      <path
        d="M14.7 2.5C15.1 6.7 12.1 9.1 10.6 11.4C9.1 13.7 9.4 16.4 11 17.8C10.5 16 11.5 14.3 13 13.2C13.6 15.8 16 16.9 16.2 19.6C16.3 20.8 15.6 22 14.3 22.8C18.2 22.4 21.5 19.1 21.5 14.8C21.5 9.8 17.5 6.4 14.7 2.5ZM6.5 15.8C6.5 21.1 9.9 25.5 14.2 25.5C18.8 25.5 22 21.6 22 16.2"
        fill={`url(#flame-${uid})`}
        stroke={active ? "#C2410C" : "#94A3B8"}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface StreakCardProps {
  data: StreakCalendarData | null | undefined;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  showCalendar?: boolean;
  compactCalendar?: boolean;
  className?: string;
}

export function StreakCard({
  data,
  loading = false,
  error = false,
  onRetry,
  showCalendar = false,
  compactCalendar = true,
  className,
}: StreakCardProps) {
  if (loading) {
    return (
      <div
        className={cn("h-36 animate-pulse rounded-xl border bg-slate-50", className)}
        style={{ borderColor: S.line }}
      />
    );
  }

  if (error || !data) {
    return (
      <div
        className={cn("rounded-xl border bg-white p-4 text-sm", className)}
        style={{ borderColor: S.line }}
      >
        <p className="font-semibold" style={{ color: S.ink }}>
          Daily Streak unavailable
        </p>
        <p className="mt-1 text-xs" style={{ color: S.muted }}>
          Could not load verified practice activity right now.
        </p>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg border px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
            style={{ borderColor: S.line, color: S.ink }}
          >
            Try again
          </button>
        ) : null}
      </div>
    );
  }

  const status = getStreakState(data);
  const flameActive = data.current_streak > 0 || data.today_completed;

  return (
    <div className={cn("space-y-3", className)}>
      <div
        className="rounded-xl border bg-white p-4"
        style={{ borderColor: data.today_completed ? "#BBF7D0" : S.line }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: flameActive ? "#FFF7ED" : S.soft,
                borderColor: flameActive ? "#FED7AA" : S.line,
              }}
            >
              <FlameEmblem active={flameActive} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xl font-bold tabular-nums" style={{ color: S.ink }}>
                  {data.current_streak} day{data.current_streak === 1 ? "" : "s"}
                </span>
                {data.today_completed ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: "#F0FDF4",
                      borderColor: "#BBF7D0",
                      color: S.emeraldDark,
                    }}
                  >
                    <CheckCircle2 className="h-3 w-3" /> Completed today
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                    <Clock className="h-3 w-3" /> Goal open today
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs font-medium" style={{ color: S.ink }}>
                {status.headline}
              </p>
              <p className="mt-0.5 text-xs" style={{ color: S.muted }}>
                {status.detail}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 border-t pt-2.5 sm:border-t-0 sm:pt-0" style={{ borderColor: S.line }}>
            <div>
              <p className="text-[11px] font-medium" style={{ color: S.muted }}>
                Longest streak
              </p>
              <p className="text-sm font-bold tabular-nums" style={{ color: S.navy }}>
                {data.longest_streak} day{data.longest_streak === 1 ? "" : "s"}
              </p>
            </div>
            <div className="h-7 w-px bg-slate-200" />
            <div>
              <p className="text-[11px] font-medium" style={{ color: S.muted }}>
                Active days
              </p>
              <p className="text-sm font-bold tabular-nums" style={{ color: S.navy }}>
                {data.total_active_days}
              </p>
            </div>
          </div>
        </div>
      </div>

      {showCalendar ? <StreakCalendar data={data} compact={compactCalendar} /> : null}
    </div>
  );
}
