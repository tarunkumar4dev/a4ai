// The "demo pass": a ticket that fills in while the visitor chooses, with the 30 minutes split between their topics.
import type { ReactNode } from "react";
import { agenda, DEMO_MINUTES, dayLabel, istDay, timeLabel, type TopicId } from "../../../supabase/functions/book-demo/rules";
import { DEFAULT_COLORS, topicLook } from "./topicLook";

export default function DemoPass({ topics, slot, flexible, name, organization, children }: {
  topics: TopicId[]; slot: string | null; flexible: boolean; name: string; organization: string; children?: ReactNode;
}) {
  const plan = agenda(topics);
  const colors = topics.length ? topicLook(topics[0]).colors : DEFAULT_COLORS;
  let at = 0;
  return (
    <section
      aria-label="Your demo pass"
      className="relative rounded-[24px] text-ink shadow-ds-md"
      style={{ backgroundImage: `linear-gradient(145deg, ${colors.from}, ${colors.to})` }}
    >
      <div className="p-6 pb-5">
        <div className="flex items-center justify-between text-[13px] font-bold">
          <span>Your demo pass</span>
          <span className="rounded-full bg-white/80 px-2.5 py-1 text-xs">{DEMO_MINUTES} min, online</span>
        </div>

        <p className="mt-5 text-[13px] font-semibold text-[#4B5563]">
          {slot ? dayLabel(istDay(Date.parse(slot))) : flexible ? "Time" : "Day and time"}
        </p>
        <p className="font-halenoir text-[2rem] font-bold leading-tight tracking-[-0.02em]" data-testid="pass-time">
          {slot ? <>{timeLabel(slot)} <span className="text-base font-semibold tracking-normal">IST</span></> : flexible ? "We'll fix it together" : "Pick a time"}
        </p>

        {/* The 30 minutes to scale */}
        <div className="mt-5 flex h-2.5 gap-[3px]" aria-hidden="true">
          {plan.map((p) => (
            <span key={p.label} className="rounded-full" style={{ flexGrow: p.min, flexBasis: 0, background: p.id ? topicLook(p.id).colors.accent : "rgba(17,17,17,0.35)" }} />
          ))}
        </div>
        <ol className="mt-3.5 space-y-2 text-sm" data-testid="pass-agenda">
          {plan.map((p) => {
            const from = at;
            at += p.min;
            return (
              <li key={p.label} className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.id ? topicLook(p.id).colors.accent : "rgba(17,17,17,0.35)" }} aria-hidden="true" />
                <span className={`min-w-0 flex-1 ${p.id ? "font-bold" : ""}`}>{p.label}</span>
                <span className="shrink-0 tabular-nums text-[#4B5563]">{from} to {at} min</span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Perforation */}
      <div className="relative h-6" aria-hidden="true">
        <span className="absolute -left-3 top-0 h-6 w-6 rounded-full bg-white" />
        <span className="absolute -right-3 top-0 h-6 w-6 rounded-full bg-white" />
        <span className="absolute inset-x-5 top-1/2 border-t-2 border-dashed border-[#111111]/25" />
      </div>

      <div className="p-6 pt-4">
        <p className="break-words text-base font-bold">{name.trim() || "Your name"}</p>
        <p className="break-words text-sm text-[#4B5563]">{organization.trim() || "Your school or institute"}</p>
        {children}
      </div>
    </section>
  );
}
