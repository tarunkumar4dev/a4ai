import { Lock } from "lucide-react";
import type { NavigateFunction } from "react-router-dom";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { planLimitText, upgradePath, type PlanLimit } from "@/lib/quota";

/** Shown wherever a plan limit stopped an action. Everything on it comes from the server's refusal. */
export function LimitCard({ limit, className = "" }: { limit: PlanLimit; className?: string }) {
  const navigate = useNavigate();
  const t = planLimitText(limit);
  const path = upgradePath(limit);
  return (
    <div role="alert" className={`rounded-2xl border border-amber-200 bg-amber-50 p-4 text-left dark:border-amber-800 dark:bg-amber-950 ${className}`}>
      <div className="flex items-start gap-3">
        <Lock size={18} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-amber-950 dark:text-amber-100">{t.title}</p>
          <p className="mt-1 break-words text-[13px] leading-snug text-amber-900 dark:text-amber-200">{t.body}</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" onClick={() => navigate(path)}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[#111111] px-4 text-sm font-bold text-white hover:bg-[#222222]">
              {t.action}
            </button>
            {path !== "/pricing" && (
              <button type="button" onClick={() => navigate("/pricing")}
                className="min-h-[44px] text-sm font-semibold text-amber-900 underline underline-offset-2 dark:text-amber-200">
                Compare plans
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The same message as a toast, for screens that report errors with toasts. */
export function toastPlanLimit(limit: PlanLimit, navigate: NavigateFunction) {
  const t = planLimitText(limit);
  toast.error(t.title, {
    description: t.body, duration: 12_000,
    action: { label: "Upgrade", onClick: () => navigate(upgradePath(limit)) },
  });
}
