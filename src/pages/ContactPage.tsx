// ContactPage.tsx — /contact, "Book a demo": pick what to see, pick a time, and a demo pass fills in beside the form.
// Saved and mailed to the a4ai team by the book-demo Edge Function; its rules.ts decides which times are open.
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowRight, CalendarPlus, Check, Download, Loader2, Mail, Phone } from "lucide-react";
import PageShell, { BTN_PRIMARY, BTN_SECONDARY, Container } from "@/components/site/PageShell";
import DemoPass from "@/components/demo/DemoPass";
import { topicLook } from "@/components/demo/topicLook";
import { bookDemo, fetchTaken, TEAM_EMAIL, TEAM_PHONE } from "@/lib/demoApi";
import {
  dayLabel, dayParts, googleCalendarUrl, icsFile, istDay, MAX_TOPICS, openDays, ORG_TYPES, slotLabel, slotsOn, timeLabel, TOPICS, topicLabels, visitorEvent, type TopicId,
} from "../../supabase/functions/book-demo/rules";

const EMPTY = { name: "", email: "", phone: "", organization: "", organizationType: "School", studentCount: "", message: "", website: "" };
type Field = keyof typeof EMPTY;
type Errors = Partial<Record<Field | "slot", string>>;

const FIELD =
  "h-12 w-full rounded-xl border bg-white px-3.5 text-[15px] text-ink outline-none focus:border-ink focus-visible:ring-2 focus-visible:ring-coral";
const LABEL = "mb-1.5 block text-[13px] font-semibold text-[#374151]";
const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2";
const PARTS = [
  { label: "Morning", until: 12 },
  { label: "Afternoon", until: 16 },
  { label: "Evening", until: 24 },
];
const hourOf = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).getUTCHours();

function Step({ n, title, sub, children }: { n: number; title: string; sub?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`step-${n}`} className="rounded-[24px] border border-line bg-white p-5 sm:p-7">
      <div className="flex items-start gap-3.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-coral-subtle text-sm font-bold text-coral-strong" aria-hidden="true">{n}</span>
        <div>
          <h2 id={`step-${n}`} className="font-halenoir text-xl font-bold leading-8 tracking-[-0.01em] text-ink">{title}</h2>
          {sub && <p className="text-sm text-ink-secondary">{sub}</p>}
        </div>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

export default function ContactPage() {
  // "Get this plan" on /pricing opens this page with the plan already written in the message.
  const fromPricing = useLocation().state as { organizationType?: string; message?: string } | null;
  const [form, setForm] = useState(() => ({
    ...EMPTY,
    organizationType: ORG_TYPES.find((t) => t === fromPricing?.organizationType) ?? EMPTY.organizationType,
    message: fromPricing?.message ?? "",
  }));
  const [topics, setTopics] = useState<TopicId[]>(fromPricing?.message ? ["plans"] : []);
  const [now, setNow] = useState(() => Date.now());
  const [taken, setTaken] = useState<string[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [flexible, setFlexible] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ mailed: boolean; confirmed: boolean } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => { void fetchTaken().then(setTaken); }, []);
  useEffect(() => {
    if (!done) return;
    window.scrollTo(0, 0);
    doneRef.current?.focus({ preventScroll: true });
  }, [done]);

  // Days with at least one free time; the first one is open from the start.
  const days = useMemo(() => {
    const booked = new Set(taken);
    return openDays(now).map((d) => ({ day: d, slots: slotsOn(d, now).filter((s) => !booked.has(s)) })).filter((d) => d.slots.length > 0);
  }, [now, taken]);
  const current = days.find((d) => d.day === day) ?? days[0];

  const set = (key: Field) => (e: { target: { value: string } }) => {
    setForm((s) => ({ ...s, [key]: e.target.value }));
    if (errors[key]) setErrors((x) => ({ ...x, [key]: undefined }));
  };
  const toggleTopic = (id: TopicId) =>
    setTopics((t) => (t.includes(id) ? t.filter((x) => x !== id) : t.length < MAX_TOPICS ? [...t, id] : t));
  const pickSlot = (s: string | null, anyTime = false) => {
    setSlot(s);
    setFlexible(anyTime);
    setErrors((x) => ({ ...x, slot: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const digits = form.phone.replace(/\D/g, "");
    const found: Errors = {
      ...(!slot && !flexible && { slot: "Pick a time, or choose “Contact me first”." }),
      ...(form.name.trim().length < 2 && { name: "Enter your name." }),
      ...(!/^[^\s@,<>"']+@[^\s@,<>"']+\.[^\s@,<>"']+$/.test(form.email.trim()) && { email: "Enter a valid email." }),
      ...((digits.length < 10 || digits.length > 15) && { phone: "Enter a valid phone number." }),
      ...(form.organization.trim().length < 2 && { organization: "Enter your school or institute's name." }),
    };
    setErrors(found);
    setFailed("");
    const first = Object.keys(found)[0];
    if (first) {
      formRef.current?.querySelector<HTMLElement>(first === "slot" ? "[data-slot]" : `#c-${first}`)?.focus();
      return;
    }
    setSending(true);
    const r = await bookDemo({
      slot_at: slot, topics, name: form.name, email: form.email, phone: form.phone, organization: form.organization,
      organization_type: form.organizationType, student_count: form.studentCount, message: form.message, website: form.website,
    });
    setSending(false);
    if (r.ok === true) { setDone({ mailed: r.mailed, confirmed: r.confirmed }); return; }
    if (r.taken && slot) {
      const gone = slot;
      setTaken((t) => [...t, gone]);
      setSlot(null);
      setNow(Date.now());
      setErrors({ slot: r.error });
      void fetchTaken().then((t) => t.length && setTaken(t));
      formRef.current?.querySelector<HTMLElement>("[data-slot]")?.focus();
      return;
    }
    setFailed(r.error);
  };

  const summary = [
    `Demo time: ${slot ? slotLabel(slot) : "Please contact me first"}`,
    `Name: ${form.name}`, `School or institute: ${form.organization} (${form.organizationType})`,
    `Phone: ${form.phone}`, `Email: ${form.email}`, form.studentCount && `Students: ${form.studentCount}`,
    `I'd like to see: ${topicLabels(topics).join(", ") || "A quick tour"}`, form.message && `Message: ${form.message}`,
  ].filter(Boolean).join("\n");
  const mailto = `mailto:${TEAM_EMAIL}?subject=${encodeURIComponent(`Demo: ${form.organization}`)}&body=${encodeURIComponent(summary)}`;
  const pass = { topics, slot, flexible, name: form.name, organization: form.organization };

  const meta = {
    title: "Book a demo | a4ai",
    description: "Pick what you want to see and a time that suits you. A live 30-minute a4ai demo for teachers, schools and coaching institutes.",
    path: "/contact",
  };

  if (done) {
    const event = visitorEvent(slot!, topics);
    const downloadIcs = () => {
      const url = URL.createObjectURL(new Blob([icsFile({ ...event, uid: `demo-${Date.parse(slot!)}`, now: Date.now() })], { type: "text/calendar" }));
      Object.assign(document.createElement("a"), { href: url, download: "a4ai-demo.ics" }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    };
    return (
      <PageShell meta={meta}>
        <Container className="py-12 sm:py-16">
          <div className="mx-auto grid max-w-[980px] items-center gap-10 lg:grid-cols-[1fr_400px]">
            <div>
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-status-success-subtle text-status-success">
                <Check className="h-6 w-6" aria-hidden="true" />
              </span>
              <h1 ref={doneRef} tabIndex={-1} className="mt-5 font-halenoir text-[2.25rem] font-bold leading-[1.1] tracking-[-0.02em] text-ink outline-none sm:text-[2.75rem]">
                {slot ? "Your demo is booked." : "We've got your request."}
              </h1>
              <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-ink-secondary">
                {slot
                  ? <>See you on <b className="text-ink">{slotLabel(slot)}</b>. {done.confirmed ? "We've emailed the details to" : "We'll send the joining link to"} <b className="text-ink [overflow-wrap:anywhere]">{form.email.trim()}</b>{done.confirmed ? ". The joining link will come there before the demo." : " before the demo."}</>
                  : <>We&apos;ll write to <b className="text-ink [overflow-wrap:anywhere]">{form.email.trim()}</b> or call <b className="text-ink">{form.phone.trim()}</b> to fix a time.</>}
              </p>
              {slot && (
                <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                  <a href={googleCalendarUrl(event)} target="_blank" rel="noreferrer" className={BTN_PRIMARY}>
                    <CalendarPlus className="h-4 w-4" aria-hidden="true" /> Add to Google Calendar
                  </a>
                  <button type="button" onClick={downloadIcs} className={BTN_SECONDARY}>
                    <Download className="h-4 w-4" aria-hidden="true" /> Other calendar
                  </button>
                </div>
              )}
              {!done.mailed && (
                <p className="mt-6 max-w-xl rounded-2xl bg-status-warning-subtle p-4 text-sm text-status-warning">
                  Your request is saved, but our email alert didn&apos;t go out.{" "}
                  <a href={mailto} className="font-bold underline underline-offset-2">Send it to us by email</a> too, so we see it right away.
                </p>
              )}
              <p className="mt-7 text-sm text-ink-secondary">
                {done.confirmed && "Can't find our email? Check your spam folder. "}Need to change something? Write to <a href={`mailto:${TEAM_EMAIL}`} className="font-semibold text-coral-strong hover:underline">{TEAM_EMAIL}</a>.{" "}
                <Link to="/features" className="font-semibold text-ink underline underline-offset-4">See all features</Link>
              </p>
            </div>
            <DemoPass {...pass} />
          </div>
        </Container>
      </PageShell>
    );
  }

  const field = (key: "name" | "email" | "phone" | "organization", label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div>
      <label htmlFor={`c-${key}`} className={LABEL}>{label}</label>
      <input
        id={`c-${key}`} value={form[key]} onChange={set(key)} aria-required="true" aria-invalid={Boolean(errors[key]) || undefined}
        aria-describedby={errors[key] ? `c-${key}-error` : undefined}
        className={`${FIELD} ${errors[key] ? "border-status-danger" : "border-line"}`} {...props}
      />
      {errors[key] && <p id={`c-${key}-error`} className="mt-1.5 text-[13px] font-semibold text-status-danger">{errors[key]}</p>}
    </div>
  );

  return (
    <PageShell meta={meta}>
      <Container className="pb-16 pt-10 sm:pt-14">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <span className="inline-flex items-center rounded-full bg-coral-subtle px-3.5 py-1 text-xs font-semibold text-coral-strong sm:text-[13px]">Book a demo</span>
            <h1 className="mt-4 font-halenoir font-bold tracking-[-0.02em] text-ink" style={{ fontSize: "clamp(2.25rem, 1.5rem + 2.8vw, 3.5rem)", lineHeight: 1.08 }}>
              Build your own <span className="block text-coral">30-minute demo.</span>
            </h1>
            <p className="mt-4 max-w-xl text-[16px] leading-relaxed text-ink-secondary sm:text-[18px]">
              Choose what you want to see and when. We&apos;ll show it to you live and answer your questions.
            </p>
          </div>
          <div className="text-[15px] text-ink-secondary lg:pb-1 lg:text-right">
            <p>Only have a question?</p>
            <p className="mt-1.5 flex flex-wrap gap-x-5 gap-y-2 lg:justify-end">
              <a href={`mailto:${TEAM_EMAIL}`} className="inline-flex items-center gap-2 font-semibold text-ink hover:underline"><Mail className="h-4 w-4 text-coral-strong" aria-hidden="true" />{TEAM_EMAIL}</a>
              <a href={TEAM_PHONE.href} className="inline-flex items-center gap-2 font-semibold text-ink hover:underline"><Phone className="h-4 w-4 text-coral-strong" aria-hidden="true" />{TEAM_PHONE.label}</a>
            </p>
          </div>
        </div>

        <form ref={formRef} onSubmit={submit} noValidate className="mt-9 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-8">
          <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={form.website} onChange={set("website")} />
          <div className="min-w-0 space-y-5">
            <Step n={1} title="What should we show you?" sub={`Pick up to ${MAX_TOPICS}, or skip this for a quick tour.`}>
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
                {TOPICS.map((t) => {
                  const { icon: Icon, colors, hint } = topicLook(t.id);
                  const on = topics.includes(t.id);
                  return (
                    <button
                      key={t.id} type="button" aria-pressed={on} disabled={!on && topics.length >= MAX_TOPICS} onClick={() => toggleTopic(t.id)}
                      className={`relative flex flex-col items-start rounded-2xl border-2 p-3.5 text-left disabled:opacity-45 ${RING} ${on ? "" : "border-line bg-white enabled:hover:bg-canvas"}`}
                      style={on ? { borderColor: colors.accent, background: colors.from } : undefined}
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ background: colors.to, color: colors.accent }}>
                        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                      </span>
                      {on && (
                        <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full text-white" style={{ background: colors.accent }}>
                          <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                        </span>
                      )}
                      <span className="mt-3 text-sm font-bold leading-snug text-ink">{t.label}</span>
                      <span className="mt-1 text-[13px] leading-snug text-ink-secondary">{hint}</span>
                    </button>
                  );
                })}
              </div>
            </Step>

            <Step n={2} title="When suits you?" sub="All times are in India time (IST).">
              {current && (
                <>
                  <div role="group" aria-label="Day" className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1.5 pt-1 sm:mx-0 sm:grid sm:grid-cols-7 sm:overflow-visible sm:px-0">
                    {days.map(({ day: d }) => {
                      const p = dayParts(d);
                      const on = !flexible && d === current.day;
                      return (
                        <button
                          key={d} type="button" aria-pressed={on} aria-label={dayLabel(d)}
                          onClick={() => { setDay(d); pickSlot(null); }}
                          className={`flex min-w-[62px] shrink-0 flex-col items-center rounded-2xl border py-2.5 ${RING} ${on ? "border-cta bg-cta text-white" : "border-line bg-white text-ink hover:bg-canvas"}`}
                        >
                          <span className={`text-xs font-semibold ${on ? "text-white/80" : "text-ink-secondary"}`}>{d === istDay(now) ? "Today" : p.week}</span>
                          <span className="text-xl font-bold leading-7 tabular-nums">{p.date}</span>
                          <span className={`text-xs ${on ? "text-white/80" : "text-ink-secondary"}`}>{p.month}</span>
                        </button>
                      );
                    })}
                  </div>
                  {!flexible && (
                    <div className="mt-5 space-y-4">
                      {PARTS.map((part, i) => {
                        const slots = current.slots.filter((s) => hourOf(s) < part.until && hourOf(s) >= (PARTS[i - 1]?.until ?? 0));
                        return slots.length > 0 && (
                          <div key={part.label} role="group" aria-label={`${part.label}, ${dayLabel(current.day)}`} className="sm:flex sm:gap-4">
                            <p className="mb-2 w-20 shrink-0 text-[13px] font-semibold text-ink-secondary sm:mb-0 sm:leading-[44px]">{part.label}</p>
                            <div className="grid flex-1 grid-cols-3 gap-2 min-[480px]:grid-cols-4">
                              {slots.map((s) => (
                                <button
                                  key={s} type="button" data-slot aria-pressed={slot === s} onClick={() => pickSlot(s)}
                                  className={`h-11 rounded-xl border text-sm font-semibold tabular-nums ${RING} ${slot === s ? "border-coral-strong bg-coral-subtle text-coral-strong ring-1 ring-coral-strong" : "border-line bg-white text-ink hover:bg-canvas"}`}
                                >
                                  {timeLabel(s)}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
              <button
                type="button" data-slot={current && !flexible ? undefined : true} aria-pressed={flexible} onClick={() => pickSlot(null, !flexible)}
                className={`mt-5 flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left ${RING} ${flexible ? "border-coral-strong bg-coral-subtle ring-1 ring-coral-strong" : "border-line bg-canvas hover:border-[#D1D5DB]"}`}
              >
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${flexible ? "border-coral-strong bg-coral-strong text-white" : "border-[#9CA3AF] bg-white"}`} aria-hidden="true">
                  {flexible && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
                <span className="text-sm"><b className="text-ink">Contact me first</b> <span className="text-ink-secondary">if none of these times work.</span></span>
              </button>
              {errors.slot && <p role="alert" className="mt-3 text-[13px] font-semibold text-status-danger">{errors.slot}</p>}
            </Step>

            <Step n={3} title="Who are we meeting?">
              <div className="grid gap-4 sm:grid-cols-2">
                {field("name", "Your name", { autoComplete: "name" })}
                {field("organization", "School or institute", { autoComplete: "organization" })}
                {field("email", "Email", { type: "email", autoComplete: "email", inputMode: "email" })}
                {field("phone", "Phone or WhatsApp", { type: "tel", autoComplete: "tel", placeholder: "98765 43210" })}
                <div>
                  <label htmlFor="c-type" className={LABEL}>Type</label>
                  <select id="c-type" className={`${FIELD} border-line`} value={form.organizationType} onChange={set("organizationType")}>
                    {ORG_TYPES.map((t) => <option key={t}>{t}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="c-students" className={LABEL}>Number of students <span className="font-normal text-ink-secondary">(optional)</span></label>
                  <input id="c-students" inputMode="numeric" className={`${FIELD} border-line`} placeholder="200" value={form.studentCount} onChange={set("studentCount")} />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="c-message" className={LABEL}>Message <span className="font-normal text-ink-secondary">(optional)</span></label>
                  <textarea
                    id="c-message" rows={form.message.includes("\n") ? 9 : 3} maxLength={3000} className={`${FIELD} h-auto border-line py-3`}
                    placeholder="Anything we should prepare, like your board or subjects" value={form.message} onChange={set("message")}
                  />
                </div>
              </div>
            </Step>
          </div>

          <div className="lg:sticky lg:top-24">
            <DemoPass {...pass}>
              <button type="submit" disabled={sending} className={`${BTN_PRIMARY} mt-5 w-full disabled:opacity-60`}>
                {sending ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Booking…</> : <>{flexible ? "Send my request" : "Confirm my demo"} <ArrowRight className="h-4 w-4" aria-hidden="true" /></>}
              </button>
              <div aria-live="polite">
                {failed && (
                  <p className="mt-3 rounded-xl bg-white p-3 text-[13px] font-semibold text-status-danger">
                    {failed} <a href={mailto} className="underline underline-offset-2">Or send it by email</a>
                  </p>
                )}
              </div>
            </DemoPass>
          </div>
        </form>
      </Container>
    </PageShell>
  );
}
