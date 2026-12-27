// Today's quote from a list (src/lib/dailyQuotes.ts). Swaps at midnight Indian time if the tab stays open, and is
// re-checked when the tab comes back — never on a re-render or refresh within the same day.
import { useEffect, useState } from "react";
import { msUntilIstMidnight, quoteOfDay } from "@/lib/dailyQuotes";

export function useDailyQuote(list: readonly string[]): string {
  const [quote, setQuote] = useState(() => quoteOfDay(list));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => setQuote(quoteOfDay(list));
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { refresh(); arm(); }, msUntilIstMidnight() + 1_000);
    };
    const onVisible = () => { if (document.visibilityState === "visible") { refresh(); arm(); } };
    arm();
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [list]);
  return quote;
}
