// Teacher Home: how the teacher's classes are doing (last 30 days). One surface, three readings on the same 0-100
// scale with marks at 60 and 80, coloured by band (lib/performanceBand.ts). Rows on phones, columns from 640 px.
import { ArrowDownRight, ArrowUpRight, ChevronRight } from "lucide-react";
import { Button, Card, CardHeader, Skeleton } from "@/components/ui/ds";
import { useClassNumbers } from "@/hooks/useClassNumbers";
import { performanceBand, type Band } from "@/lib/performanceBand";

const BAND: Record<Band, { word: string; hi: string; text: string; fill: string; track: string; wash: string }> = {
  good: { word: "Good", hi: "अच्छा", text: "text-status-success", fill: "bg-status-success", track: "bg-status-success-subtle", wash: "" },
  fair: { word: "Fair", hi: "ठीक", text: "text-status-warning", fill: "bg-tools", track: "bg-status-warning-subtle", wash: "" },
  // under 60: the whole reading gets a light red wash, so it is seen before anything else
  low: { word: "Low", hi: "कम", text: "text-status-danger", fill: "bg-status-danger", track: "bg-surface", wash: "bg-status-danger-subtle" },
};

interface Reading {
  id: string;
  label: string;
  value: number | null;
  note: string;
  /** change from the 30 days before, in points */
  change: number | null;
}

export default function ClassNumbers({ userId, lang, onOpen }: { userId?: string; lang?: "en" | "hi"; onOpen: () => void }) {
  const { visible, model, failed, retry, target, pass } = useClassNumbers(userId);
  const hi = lang === "hi";
  const t = (en: string, hiText: string) => (hi ? hiText : en);
  if (!visible) return null;

  const att = model?.att?.rate ?? null;
  const avg = model?.marks?.avg ?? null;
  const passRate = model?.marks?.passRate ?? null;
  const results = model?.marks?.results ?? 0;
  const diff = (now: number | null, before: number | null | undefined) =>
    now != null && before != null ? Math.round((now - before) * 10) / 10 : null;

  const readings: Reading[] = [
    {
      id: "attendance", label: t("Attendance", "उपस्थिति"), value: att,
      note: att == null ? t("Nothing marked yet", "अभी कुछ दर्ज नहीं")
        : att >= target ? t(`Meets the ${target}% target`, `${target}% लक्ष्य पूरा`) : t(`Under the ${target}% target`, `${target}% लक्ष्य से कम`),
      change: diff(att, model?.prevAttRate),
    },
    {
      id: "average", label: t("Class average", "कक्षा औसत"), value: avg,
      note: avg == null ? t("No marks yet", "अभी मार्क्स नहीं") : t(`From ${results} result${results === 1 ? "" : "s"}`, `${results} नतीजों से`),
      change: diff(avg, model?.prevMarksAvg),
    },
    {
      id: "passing", label: t("Passing rate", "पास प्रतिशत"), value: passRate,
      note: passRate == null ? t("No marks yet", "अभी मार्क्स नहीं") : t(`Scored ${pass}% or more`, `${pass}% या अधिक अंक`),
      change: diff(passRate, model?.prevPassRate),
    },
  ];

  return (
    <Card as="section" aria-labelledby="home-numbers" padding="none" className="overflow-hidden" data-testid="home-class-numbers">
      <CardHeader
        id="home-numbers"
        title={t("How your classes are doing", "आपकी कक्षाएँ कैसी चल रही हैं")}
        description={t("All your classes, last 30 days", "आपकी सभी कक्षाएँ, पिछले 30 दिन")}
        action={
          <Button variant="ghost" size="sm" onClick={onOpen}>
            {t("Details", "विवरण")} <ChevronRight aria-hidden="true" />
          </Button>
        }
        className="px-4 pt-4 sm:px-6 sm:pt-5"
      />

      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 px-4 pb-4 pt-3 sm:px-6 sm:pb-5">
          <p className="text-ds-sm text-ink-secondary">{t("Couldn't load these numbers.", "ये आंकड़े लोड नहीं हो सके।")}</p>
          <Button variant="secondary" size="sm" onClick={retry}>{t("Retry", "फिर कोशिश करें")}</Button>
        </div>
      ) : !model ? (
        <div role="status" className="grid gap-4 p-4 sm:grid-cols-3 sm:px-6 sm:pb-5">
          <span className="sr-only">Loading your class numbers…</span>
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}
        </div>
      ) : (
        <dl className="mt-3 grid divide-y divide-line-subtle border-t border-line-subtle sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {readings.map((r) => {
            const band = r.value == null ? null : BAND[performanceBand(r.value)];
            return (
              <div key={r.id} data-testid={`home-number-${r.id}`} data-band={r.value == null ? "none" : performanceBand(r.value)}
                className={`grid grid-cols-[minmax(0,1fr)_auto] content-start items-center gap-x-3 px-4 py-3 sm:grid-cols-1 sm:px-6 sm:py-4 ${band?.wash ?? ""}`}>
                <dt className="text-ds-sm font-medium text-ink-secondary">{r.label}</dt>
                <dd className={`font-halenoir text-ds-3xl font-bold tabular-nums tracking-ds-tight sm:mt-1 sm:text-ds-4xl ${band?.text ?? "text-ink-muted"}`}>
                  {r.value == null ? "—" : <>{r.value}<span className="ml-0.5 text-ds-lg font-semibold">%</span></>}
                </dd>
                <dd className="col-span-full mt-2" aria-hidden="true">
                  <div className={`h-1.5 overflow-hidden rounded-ds-full ${band?.track ?? "bg-line-subtle"}`}>
                    {band && <div className={`h-full rounded-ds-full ${band.fill}`} style={{ width: `${Math.min(100, Math.max(0, r.value!))}%` }} />}
                  </div>
                  {/* the 60 and 80 lines, under the bar so they never cut the reading */}
                  <div className="relative h-1.5">
                    {[60, 80].map((mark) => <span key={mark} className="absolute top-0.5 h-1 w-px bg-ink-muted" style={{ left: `${mark}%` }} />)}
                  </div>
                </dd>
                <dd className="col-span-full mt-1 text-ds-xs text-ink-secondary">
                  {band && <span className={`font-semibold ${band.text}`}>{hi ? band.hi : band.word}</span>}
                  {band ? " · " : ""}{r.note}
                </dd>
                {r.change != null && r.change !== 0 && (
                  <dd className="col-span-full mt-0.5 flex items-center gap-1 text-ds-xs text-ink-muted">
                    {r.change > 0
                      ? <ArrowUpRight className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                      : <ArrowDownRight className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />}
                    <span className="tabular-nums">
                      {t(`${r.change > 0 ? "Up" : "Down"} ${Math.abs(r.change)} points on the 30 days before`,
                        `पिछले 30 दिनों से ${Math.abs(r.change)} अंक ${r.change > 0 ? "ऊपर" : "नीचे"}`)}
                    </span>
                  </dd>
                )}
              </div>
            );
          })}
        </dl>
      )}
    </Card>
  );
}
