// Student experience end to end (dashboard, practice, rewards + shared nav). Supabase and the NCERT backend
// endpoints are mocked in the browser — no live DB, no live backend. Data shapes follow the real responses
// (get_my_contests from 29_contest_feed.sql, /ncert-question-stats and /ncert-questions checked on prod, 1 Nov).
import { test, expect, type BrowserContext, type Page, type Route } from "@playwright/test";

const MOCK = "http://mock.supabase.local";
const UID = "5b8f0c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b"; // a real UUID: CoinContext only reads coins for UUID users
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;

function session(name: string) {
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, role: "authenticated", aud: "authenticated", exp })}.sig`;
  const user = { id: UID, aud: "authenticated", role: "authenticated", email: "asha@example.com",
    user_metadata: { full_name: name, role: "student" }, app_metadata: { provider: "email" }, created_at: "2026-10-01T00:00:00Z" };
  return { access_token: jwt, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp, user };
}

type Opts = { empty?: boolean; coins?: number | null; backendDown?: boolean; signedOut?: boolean; leaderboardMissing?: boolean; testMarks?: boolean };

class StudentDb {
  opts: Opts;
  calls: Record<string, number> = {};
  startSessionCalls: Array<{ chapter: string; language: string; sessionId: string | null }> = [];
  sessionJson: ReturnType<typeof session> | null = null;
  coins: number;
  totalEarned: number;
  rewardedQIds = new Set<number>();
  bookmarks = new Set<number>();
  revealedQIds = new Set<number>();
  sessionAttempts = new Map<string, { selected_option: number | null; submitted_answer: string | null; is_correct: boolean; is_revealed: boolean; coins_awarded: number }>();
  sessionMeta = { id: "sess-real-1", class_grade: "10", subject: "Mathematics", chapter: "Real Numbers", language: "en", attempted_count: 0, correct_count: 0, coins_earned: 0 };
  extraSessions = new Map<string, { id: string; class_grade: string; subject: string; chapter: string; language: "en" | "hi"; status: "in_progress" | "completed"; total_questions: number; attempted_count: number; correct_count: number; incorrect_count: number; skipped_count: number; coins_earned: number; current_page: number; current_index: number; started_at: string; last_activity_at: string }>();
  lastExtraSessionId: string | null = null;

  constructor(opts: Opts = {}) {
    this.opts = opts;
    this.coins = opts.coins ?? 250;
    this.totalEarned = Math.max(opts.coins ?? 250, 300);
  }
  hit(k: string) { this.calls[k] = (this.calls[k] ?? 0) + 1; }

  feed(view: string) {
    const now = Date.now();
    const iso = (ms: number) => new Date(now + ms).toISOString();
    const base = { class_grade: "10", duration_minutes: 45, total_questions: 25, total_marks: 25, status: "active", answer_mode: "after_test",
      attempts: 12, registered_at: null, results_pending: false, my_score: null, my_percentage: null, my_submitted_at: null, expires_at: null };
    const upcoming = this.opts.empty ? [] : [
      { ...base, id: "c-open", short_code: "open0003", title: "Algebra Practice Contest", subject: "Mathematics", scheduled_at: null, my_state: "in_progress" },
      { ...base, id: "c-soon", short_code: "soon0002", title: "Sunday Chemistry Mock", subject: "Chemistry", scheduled_at: iso(2 * 86400_000), my_state: "registered" },
    ];
    const past = this.opts.empty ? [] : [
      { ...base, id: "c-done", short_code: "done0004", title: "Light & Electricity Test", subject: "Physics", scheduled_at: null, my_state: "submitted", my_score: 20, my_percentage: 80, my_submitted_at: iso(-86400_000) },
      { ...base, id: "c-pend", short_code: "pend0005", title: "Optics Unit Test", subject: "Physics", scheduled_at: null, my_state: "submitted", results_pending: true, my_submitted_at: iso(-2 * 86400_000) },
    ];
    const items = view === "past" ? past : upcoming;
    return { server_now: new Date(now).toISOString(), view, items, next_cursor: null,
      counts: { upcoming: upcoming.length, past: past.length, live: upcoming.length ? 1 : 0 },
      subjects: [], next: upcoming[0] ?? null, scheduled: upcoming.filter((x) => x.scheduled_at).map((x) => x.scheduled_at) };
  }

  private bilingualAccountancy(lang: "en" | "hi") {
    if (lang === "hi") {
      return Array.from({ length: 11 }, (_, i) => ({
        id: 951 + i,
        question_number: `H${i + 1}`,
        question_text: `हिन्दी पीवाईक्यू प्रश्न ${i + 1}: साझेदारी लाभ अनुपात?`,
        question_type: "mcq",
        difficulty: "medium",
        answer: "(A) समान",
        options: ["समान", "2:1"],
        language: "hi",
        pair_id: `pair-${i + 1}`,
        section: "CBSE 2026",
      }));
    }
    return Array.from({ length: 12 }, (_, i) => ({
      id: 901 + i,
      question_number: `E${i + 1}`,
      question_text: i < 2 ? `NCERT EN Question ${i + 1}: Default profit ratio?` : `English PYQ Question ${i + 1}: Partnership ratio?`,
      question_type: "mcq",
      difficulty: "medium",
      answer: "(A) Equal",
      options: ["Equal", "2:1"],
      language: i < 2 ? null : "en",
      pair_id: i < 2 ? null : `pair-${i - 1}`,
      section: i < 2 ? "1.2" : "CBSE 2026",
    }));
  }

  stats(subject: string, language = "en") {
    const lang = language === "hi" ? "hi" : "en";
    if (subject === "Accountancy") {
      if (lang === "hi") {
        return {
          ok: true,
          language_filtered: true,
          language: "hi",
          chapters: [{ chapter: "Partnership Basic Concepts", total: 11, chapter_no: 1, types: [{ name: "mcq", count: 11 }] }],
        };
      }
      return {
        ok: true,
        language_filtered: true,
        language: "en",
        chapters: [{ chapter: "Partnership Basic Concepts", total: 12, chapter_no: 1, types: [{ name: "mcq", count: 12 }] }],
      };
    }
    if (lang === "hi") {
      return { ok: true, language_filtered: true, language: "hi", chapters: [] };
    }
    if (subject !== "Mathematics") return { ok: true, language_filtered: true, chapters: [{ chapter: `${subject} basics`, total: 30, chapter_no: 1, types: [{ name: "exercise", count: 30 }] }] };
    return { ok: true, language_filtered: true, chapters: [
      { chapter: "Real Numbers", total: 24, chapter_no: 1, types: [{ name: "exercise", count: 14 }, { name: "example", count: 10 }] },
      { chapter: "Polynomials", total: 18, chapter_no: 2, types: [{ name: "exercise", count: 18 }] },
      { chapter: "Triangles", total: 4, chapter_no: 6, types: [{ name: "mcq", count: 4 }] },
      { chapter: "Statistics", total: 9, chapter_no: 13, types: [{ name: "mcq", count: 9 }] },
    ] };
  }

  questions(url: URL) {
    const ch = url.searchParams.get("chapter") || "";
    const lang = url.searchParams.get("language") === "hi" ? "hi" : "en";
    if (ch === "Partnership Basic Concepts") {
      const offset = Number(url.searchParams.get("offset") || 0);
      const list = this.bilingualAccountancy(lang);
      const slice = list.slice(offset, offset + 10);
      return { ok: true, language_filtered: true, language: lang, total: list.length, hasMore: offset + 10 < list.length, limit: 10, offset, questions: slice };
    }
    if (lang === "hi") {
      return { ok: true, language_filtered: true, language: "hi", total: 0, hasMore: false, limit: 10, offset: 0, questions: [] };
    }
    if (ch === "Triangles") {
      return {
        ok: true,
        language_filtered: true,
        total: 4,
        hasMore: false,
        limit: 10,
        offset: 0,
        questions: [
          { id: 201, question_number: "6.1", question_text: "Right angle triangle vertex angle when sec A = 2?", question_type: "mcq", difficulty: "medium", answer: null, options: '["0°", "30°", "45°", "60°"]', section: "6.1" },
          { id: 202, question_number: "6.2", question_text: "Which pairs show similar triangles?", question_type: "mcq", difficulty: "medium", answer: "(a) and (c)", options: ["Pair 1", "Pair 2", "Pair 3", "Pair 4"], section: "6.2" },
          { id: 203, question_number: "6.3", question_text: "Choose the right prime:\n(a) 4\n(b) 7\n(c) 9\n(d) 15", question_type: "mcq", difficulty: "easy", answer: "(b)", options: "[]", section: "6.3" },
          { id: 204, question_number: "6.4", question_text: "State true or false: Zero is a natural number.", question_type: "exercise", difficulty: "easy", answer: "False", options: null, section: "6.4" },
        ],
      };
    }
    const offset = Number(url.searchParams.get("offset") || 0);
    const qs = [
      { id: 101, question_number: "1.1", question_text: "Prove that $\\sqrt{2}$ is irrational.", question_type: "exercise", difficulty: "medium", answer: "None", options: null, section: "EXERCISE 1.1" },
      { id: 102, question_number: "2", question_text: "Which of these is a rational number?", question_type: "mcq", difficulty: "easy", answer: "(b)", options: ["√2", "0.25", "π", "√3"], section: "1.2" },
      { id: 103, question_number: "Ex 1", question_text: "Find the HCF of 96 and 404.", question_type: "example", difficulty: "hard", answer: "HCF = 4", options: null, image_url: "https://img.example.invalid/fig.png", section: "Examples" },
      { id: 103, question_number: "Ex 1", question_text: "duplicate row", question_type: "example" },
    ];
    return { ok: true, language_filtered: true, total: 24, questions: offset === 0 ? qs : qs.slice(0, 2).map((q) => ({ ...q, id: q.id + offset })), hasMore: offset < 20, limit: 10, offset };
  }

  async install(ctx: BrowserContext | Page, name = "Asha Verma") {
    if (!this.opts.signedOut) await ctx.addInitScript(([s]) => { localStorage.setItem("a4ai.auth.token", s); }, [JSON.stringify(session(name))]);
    this.sessionJson = session(name);
    await ctx.route(`${MOCK}/**`, (r) => this.handle(r));
    await ctx.route((u) => !["localhost", "mock.supabase.local"].includes(u.hostname), (r) => r.abort()); // also fails the figure image
    await ctx.route("**/images/LOGO.png", (r) => r.abort());
    await ctx.route("**/api/v1/test-generator/ncert-question-stats*", (r) => {
      this.hit("stats");
      if (this.opts.backendDown) return r.abort("connectionrefused");
      const u = new URL(r.request().url());
      return this.json(r, this.stats(u.searchParams.get("subject") || "", u.searchParams.get("language") || "en"));
    });
    await ctx.route("**/api/v1/test-generator/ncert-questions*", (r) => {
      this.hit("questions");
      if (this.opts.backendDown) return r.abort("connectionrefused");
      return r.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(this.questions(new URL(r.request().url()))) });
    });
  }

  private json(route: Route, body: unknown, status = 200) {
    return route.fulfill({ status, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  private handle(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    if (url.pathname.startsWith("/auth/v1/token")) return this.json(route, this.sessionJson);   // password sign-in
    if (url.pathname.startsWith("/auth/v1/user")) return this.json(route, this.sessionJson?.user ?? {});
    if (url.pathname.startsWith("/auth/")) return this.json(route, {});
    const table = url.pathname.replace("/rest/v1/", "");
    const one = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
    if (table === "rpc/get_my_access") return this.json(route, [{ institute_id: null, institute_name: null, primary_role: "none", home_route: "/dashboard", hod_department_ids: [], proctor_section_ids: [], teaching_batch_ids: [] }]);
    if (table === "rpc/get_my_test_marks" && this.opts.testMarks) return this.json(route, [
      { test_id: "t2", test_date: "2026-12-06", title: "Sunday test", subject_name: "Physics", max_marks: 20, marks: 18, absent: false, class_avg: 14.5, class_highest: 20, class_taken: 30 },
      { test_id: "t1", test_date: "2026-11-29", title: "Unit test 1", subject_name: "Maths", max_marks: 40, marks: null, absent: true, class_avg: null, class_highest: null, class_taken: 3 },
    ]);
    if (table === "rpc/get_my_contests") { this.hit("feed"); return this.json(route, this.feed(JSON.parse(req.postData() || "{}").p_view)); }

    // New Gamification, Practice & Leaderboard RPCs (disabled during backendDown tests to exercise direct-table fallback)
    if (table === "rpc/get_my_coin_summary") {
      if (this.opts.coins === null) return this.json(route, { message: "boom" }, 500);
      return this.json(route, {
        balance: this.coins,
        total_earned: this.totalEarned,
        ledger_net: this.coins,
        practice_coins: this.rewardedQIds.size,
        practice_solved: this.rewardedQIds.size,
        rules: { practice_correct: { coins: 1, active: true }, contest_correct: { coins: 10, active: false } },
      });
    }
    if (table === "rpc/get_practice_chapter_stats" && !this.opts.backendDown) {
      const body = JSON.parse(req.postData() || "{}");
      return this.json(route, this.stats(body.p_subject || "", body.p_language || "en"));
    }
    if (table === "rpc/get_my_practice_summary") {
      if (this.opts.empty || this.opts.backendDown) {
        return this.json(route, {
          got: 0, review: 0, today_marks: 0, today_solved: 0, today_attempted: 0, today: 0,
          solved_total: 0, rewarded_total: 0, attempted_total: 0, correct_total: 0, accuracy: null,
          practice_coins: 0, bookmarks_count: 0, streak: 0, last_session: null, week: [], by_subject: [], last_at: null,
        });
      }
      const extraLast = this.lastExtraSessionId ? this.extraSessions.get(this.lastExtraSessionId) ?? null : null;
      return this.json(route, {
        got: 0, review: 0, today_marks: 0, today_solved: this.rewardedQIds.size, today_attempted: this.sessionAttempts.size,
        today: this.sessionAttempts.size, solved_total: this.rewardedQIds.size, rewarded_total: this.rewardedQIds.size,
        attempted_total: this.sessionAttempts.size, correct_total: this.rewardedQIds.size,
        accuracy: this.sessionAttempts.size > 0 ? Math.round((this.rewardedQIds.size / this.sessionAttempts.size) * 100) : null,
        practice_coins: this.rewardedQIds.size, bookmarks_count: this.bookmarks.size,
        streak: this.rewardedQIds.size > 0 ? 2 : 0,
        last_session: extraLast ?? (this.sessionAttempts.size > 0 ? { ...this.sessionMeta, total_questions: 3, current_page: 0, current_index: 1 } : null),
        week: [], by_subject: [], last_at: null,
      });
    }
    if (table === "rpc/start_or_resume_practice_session" && !this.opts.backendDown) {
      const body = JSON.parse(req.postData() || "{}");
      const ch = body.p_chapter ?? "Real Numbers";
      const reqLang: "en" | "hi" = body.p_language === "hi" ? "hi" : "en";
      this.startSessionCalls.push({ chapter: ch, language: reqLang, sessionId: body.p_session_id ?? null });
      if (body.p_session_id && this.extraSessions.has(body.p_session_id)) {
        return this.json(route, this.extraSessions.get(body.p_session_id));
      }
      if (ch === "Partnership Basic Concepts") {
        const list = this.bilingualAccountancy(reqLang);
        const existing = [...this.extraSessions.values()].find((s) => s.chapter === ch && s.language === reqLang && s.status === "in_progress");
        if (existing && !body.p_new_session) {
          this.lastExtraSessionId = existing.id;
          return this.json(route, existing);
        }
        const id = `sess-acc-${reqLang}-${this.extraSessions.size + 1}`;
        const created = {
          id,
          class_grade: body.p_class ?? "12",
          subject: body.p_subject ?? "Accountancy",
          chapter: ch,
          language: reqLang,
          status: "in_progress" as const,
          total_questions: list.length,
          attempted_count: 1,
          correct_count: 1,
          incorrect_count: 0,
          skipped_count: 0,
          coins_earned: 1,
          current_page: 0,
          current_index: 0,
          started_at: "2026-12-01T00:00:00Z",
          last_activity_at: "2026-12-01T00:00:00Z",
        };
        this.extraSessions.set(id, created);
        this.lastExtraSessionId = id;
        return this.json(route, created);
      }
      if (reqLang === "hi") {
        // Non-PYQ chapter opened in Hindi has 0 questions -> do not create ghost session
        return this.json(route, {
          empty: true, id: null, class_grade: body.p_class ?? "10", subject: body.p_subject ?? "Mathematics",
          chapter: ch, language: "hi", total_questions: 0,
        });
      }
      if (body.p_new_session) this.sessionMeta = { ...this.sessionMeta, id: "sess-real-2", attempted_count: 0, correct_count: 0, coins_earned: 0 };
      return this.json(route, {
        ...this.sessionMeta,
        class_grade: body.p_class ?? "10",
        subject: body.p_subject ?? "Mathematics",
        chapter: ch,
        status: "in_progress",
        total_questions: 3,
        incorrect_count: 0,
        skipped_count: 0,
        accuracy: null,
        current_page: 0,
        current_index: 0,
        started_at: "2026-11-28T00:00:00Z",
        last_activity_at: "2026-11-28T00:00:00Z",
      });
    }
    if (table === "rpc/get_practice_questions" && !this.opts.backendDown) {
      const body = JSON.parse(req.postData() || "{}");
      const ch = body.p_chapter || "";
      const sess = body.p_session_id ? this.extraSessions.get(body.p_session_id) : null;
      const lang: "en" | "hi" = sess ? sess.language : body.p_language === "hi" ? "hi" : "en";
      if (ch === "Partnership Basic Concepts") {
        let list = this.bilingualAccountancy(lang);
        if (body.p_bookmarked_only) {
          list = list.filter((q) => this.bookmarks.has(q.id));
        }
        const offset = Number(body.p_offset ?? 0);
        const limit = Number(body.p_limit ?? 10);
        const slice = list.slice(offset, offset + limit).map((q) => ({
          ...q,
          is_verifiable: true,
          answer_mode: "mcq",
          answer: null,
          explanation: null,
          attempt: null,
          already_rewarded: this.rewardedQIds.has(q.id),
          is_bookmarked: this.bookmarks.has(q.id),
          mark: null,
        }));
        return this.json(route, { language: lang, total: list.length, hasMore: offset + limit < list.length, questions: slice });
      }
      if (lang === "hi") {
        return this.json(route, { language: "hi", total: 0, hasMore: false, questions: [] });
      }
      if (ch === "Triangles") {
        const triQs = this.questions(new URL(`${MOCK}/x?chapter=Triangles`)).questions;
        return this.json(route, {
          total: triQs.length,
          hasMore: false,
          questions: triQs.map((q) => {
            const attKey = `${body.p_session_id ?? this.sessionMeta.id}:${q.id}`;
            const att = this.sessionAttempts.get(attKey) ?? null;
            return {
              ...q,
              is_verifiable: q.id !== 201,
              answer_mode: q.id === 202 ? "mcq_multi" : q.id === 204 ? "true_false" : "mcq",
              options: q.id === 201 ? ["0°", "30°", "45°", "60°"] : q.id === 203 ? ["4", "7", "9", "15"] : q.id === 204 ? ["True", "False"] : q.options,
              answer: q.id !== 201 && !att ? null : q.answer,
              explanation: null,
              correct_index: q.id === 203 && att ? 1 : q.id === 204 && att ? 1 : null,
              correct_indices: q.id === 202 && att ? [0, 2] : q.id === 203 && att ? [1] : q.id === 204 && att ? [1] : null,
              attempt: att ? { status: "answered", ...att } : null,
              already_rewarded: this.rewardedQIds.has(q.id),
              is_bookmarked: false,
              mark: null,
            };
          }),
        });
      }
      const rawQs = this.questions(new URL(`${MOCK}/x?offset=${body.p_offset ?? 0}`)).questions.slice(0, 3);
      return this.json(route, {
        total: rawQs.length,
        hasMore: false,
        questions: rawQs.map((q) => {
          const attKey = `${body.p_session_id ?? this.sessionMeta.id}:${q.id}`;
          const att = this.sessionAttempts.get(attKey) ?? null;
          const isMcq = q.id === 102;
          return {
            ...q,
            is_verifiable: isMcq,
            explanation: null,
            answer_mode: isMcq ? "mcq" : q.id === 103 ? "self_study" : "none",
            answer: isMcq && !att && !this.revealedQIds.has(q.id) ? null : q.answer,
            correct_index: isMcq && att ? 1 : null,
            attempt: att ? { status: "answered", ...att } : this.revealedQIds.has(q.id) ? { status: "answered", selected_option: null, submitted_answer: null, is_correct: null, is_revealed: true, coins_awarded: 0 } : null,
            already_rewarded: this.rewardedQIds.has(q.id),
            is_bookmarked: this.bookmarks.has(q.id),
            mark: null,
          };
        }),
      });
    }
    if (table === "rpc/submit_practice_answer" && !this.opts.backendDown) {
      const body = JSON.parse(req.postData() || "{}");
      const qid = Number(body.p_question_id);
      const attKey = `${body.p_session_id}:${qid}`;
      const existing = this.sessionAttempts.get(attKey);
      if (existing) {
        return this.json(route, {
          ok: true, idempotent_replay: true, locked: true, attempt_id: "att-1",
          is_verifiable: qid !== 201,
          verification_status: existing.is_correct === true ? "correct" : existing.is_correct === false ? "incorrect" : "unverified",
          is_correct: existing.is_correct, correct_index: 1, answer: qid === 201 ? null : "(b)", explanation: null, coins_awarded: 0,
          already_rewarded: this.rewardedQIds.has(qid), revealed_before_submit: existing.is_revealed,
          newly_unlocked_badges: [],
          new_balance: this.coins, total_coins_earned: this.totalEarned, session: { ...this.sessionMeta, total_questions: 3 },
        });
      }
      if (qid === 201) {
        this.sessionAttempts.set(attKey, {
          selected_option: body.p_selected_option ?? null, submitted_answer: null,
          is_correct: null as unknown as boolean, is_revealed: false, coins_awarded: 0,
        });
        return this.json(route, {
          ok: true, idempotent_replay: false, locked: true, attempt_id: "att-201",
          is_verifiable: false, verification_status: "unverified", is_correct: null,
          correct_index: null, correct_indices: [], selected_options: [body.p_selected_option ?? 0],
          answer: null, explanation: null, coins_awarded: 0,
          already_rewarded: false, revealed_before_submit: false, newly_unlocked_badges: [],
          new_balance: this.coins, total_coins_earned: this.totalEarned, session: { ...this.sessionMeta, total_questions: 4 },
        });
      }
      const isCorrect =
        (qid === 102 && body.p_selected_option === 1) ||
        (qid === 202 && JSON.stringify(body.p_selected_options) === "[0,2]") ||
        (qid === 203 && body.p_selected_option === 1) ||
        (qid === 204 && body.p_selected_option === 1);
      const revealedFirst = this.revealedQIds.has(qid);
      const already = this.rewardedQIds.has(qid);
      const coinsAwarded = isCorrect && !revealedFirst && !already ? 1 : 0;
      if (coinsAwarded > 0) {
        this.rewardedQIds.add(qid);
        this.coins += coinsAwarded;
        this.totalEarned += coinsAwarded;
      }
      this.sessionAttempts.set(attKey, {
        selected_option: body.p_selected_option ?? null, submitted_answer: body.p_submitted_answer ?? null,
        is_correct: isCorrect, is_revealed: revealedFirst, coins_awarded: coinsAwarded,
      });
      this.sessionMeta.attempted_count += 1;
      if (isCorrect) this.sessionMeta.correct_count += 1;
      this.sessionMeta.coins_earned += coinsAwarded;
      return this.json(route, {
        ok: true, idempotent_replay: false, locked: true, attempt_id: "att-1",
        is_verifiable: true, verification_status: isCorrect ? "correct" : "incorrect",
        is_correct: isCorrect, correct_index: qid === 202 ? null : 1,
        correct_indices: qid === 202 ? [0, 2] : [1],
        selected_options: body.p_selected_options ?? (body.p_selected_option != null ? [body.p_selected_option] : []),
        answer: qid === 202 ? "(a) and (c)" : qid === 204 ? "False" : "(b)", explanation: null, coins_awarded: coinsAwarded,
        already_rewarded: this.rewardedQIds.has(qid), revealed_before_submit: revealedFirst,
        newly_unlocked_badges: [],
        new_balance: this.coins, total_coins_earned: this.totalEarned, session: { ...this.sessionMeta, total_questions: 3 },
      });
    }
    if (table === "rpc/report_practice_question_issue") {
      return this.json(route, { ok: true, question_id: 201, issue_type: "missing_answer_key" });
    }
    if (table === "rpc/get_my_streak_and_calendar") {
      if (this.opts.empty || this.opts.backendDown) {
        return this.json(route, {
          current_streak: 0, longest_streak: 0, total_active_days: 0, today_completed: false,
          last_active_date: null, previous_active_day: null, today: "2026-11-28", timezone: "Asia/Kolkata", days: [],
        });
      }
      return this.json(route, {
        current_streak: 3 + (this.rewardedQIds.size > 0 ? 1 : 0),
        longest_streak: 5,
        total_active_days: 9,
        today_completed: true,
        last_active_date: "2026-11-28",
        previous_active_day: "2026-11-27",
        today: "2026-11-28",
        timezone: "Asia/Kolkata",
        days: [
          { date: "2026-11-26", count: 2, coins: 2 },
          { date: "2026-11-27", count: 4, coins: 3 },
          { date: "2026-11-28", count: 1 + this.rewardedQIds.size, coins: 1 + this.rewardedQIds.size },
        ],
      });
    }
    if (table === "rpc/get_my_achievements") {
      const solved = this.opts.empty ? 0 : 120 + this.rewardedQIds.size;
      return this.json(route, {
        unique_correct_count: solved,
        highest_tier: solved >= 100 ? "bronze" : null,
        unseen_count: 0,
        badges: [
          { badge_key: "practice_bronze_100", tier: "bronze", title: "Bronze Scholar", subtitle: "Solve 100 unique verifiable NCERT questions correctly.", milestone_count: 100, sort_order: 1, unlocked: solved >= 100, unlocked_at: solved >= 100 ? "2026-11-20T10:00:00Z" : null, unlock_seen_at: "2026-11-20T10:05:00Z" },
          { badge_key: "practice_silver_500", tier: "silver", title: "Silver Solver", subtitle: "Solve 500 unique verifiable NCERT questions correctly.", milestone_count: 500, sort_order: 2, unlocked: solved >= 500, unlocked_at: null, unlock_seen_at: null },
          { badge_key: "practice_gold_1000", tier: "gold", title: "Gold Master", subtitle: "Solve 1,000 unique verifiable NCERT questions correctly.", milestone_count: 1000, sort_order: 3, unlocked: solved >= 1000, unlocked_at: null, unlock_seen_at: null },
          { badge_key: "practice_platinum_2500", tier: "platinum", title: "Platinum Grandmaster", subtitle: "Solve 2,500 unique verifiable NCERT questions correctly.", milestone_count: 2500, sort_order: 4, unlocked: solved >= 2500, unlocked_at: null, unlock_seen_at: null },
        ],
      });
    }
    if (table === "rpc/reveal_practice_answer") {
      const body = JSON.parse(req.postData() || "{}");
      this.revealedQIds.add(Number(body.p_question_id));
      return this.json(route, { ok: true, answer: Number(body.p_question_id) === 102 ? "(b)" : "HCF = 4", correct_index: Number(body.p_question_id) === 102 ? 1 : null, reward_forfeited: true });
    }
    if (table === "rpc/toggle_practice_bookmark") {
      const body = JSON.parse(req.postData() || "{}");
      const qid = Number(body.p_question_id);
      if (this.bookmarks.has(qid)) this.bookmarks.delete(qid);
      else this.bookmarks.add(qid);
      return this.json(route, { ok: true, bookmarked: this.bookmarks.has(qid) });
    }
    if (table === "rpc/get_practice_bookmarks") {
      const items = [...this.bookmarks].map((qid) => {
        if (qid >= 951) {
          return {
            question_id: qid, class_grade: "12", subject: "Accountancy", chapter: "Partnership Basic Concepts",
            question_number: `H${qid - 950}`, question_text: `हिन्दी पीवाईक्यू प्रश्न ${qid - 950}: साझेदारी लाभ अनुपात?`,
            question_type: "mcq", difficulty: "medium", language: "hi",
            is_solved: false, created_at: "2026-12-01T00:00:00Z",
          };
        }
        if (qid >= 901) {
          return {
            question_id: qid, class_grade: "12", subject: "Accountancy", chapter: "Partnership Basic Concepts",
            question_number: `E${qid - 900}`, question_text: `English PYQ Question ${qid - 900}: Partnership ratio?`,
            question_type: "mcq", difficulty: "medium", language: qid <= 902 ? null : "en",
            is_solved: false, created_at: "2026-12-01T00:00:00Z",
          };
        }
        return {
          question_id: qid, class_grade: "10", subject: "Mathematics", chapter: "Real Numbers",
          question_number: "2", question_text: "Which of these is a rational number?", question_type: "mcq", difficulty: "easy",
          language: null, is_solved: this.rewardedQIds.has(qid), created_at: "2026-11-28T00:00:00Z",
        };
      });
      const subjs = [...new Set(items.map((x) => x.subject))];
      return this.json(route, { total: items.length, items, subjects: subjs });
    }
    if (table === "rpc/get_practice_history") {
      const extraItems = [...this.extraSessions.values()].filter((s) => s.total_questions > 0);
      const baseItems = this.sessionMeta.attempted_count > 0 ? [{ ...this.sessionMeta, status: "in_progress", total_questions: 3, incorrect_count: 0, skipped_count: 0, accuracy: 100, current_page: 0, current_index: 1, started_at: "2026-11-28T00:00:00Z", last_activity_at: "2026-11-28T00:00:00Z", completed_at: null }] : [];
      const items = [...extraItems, ...baseItems];
      const subjs = [...new Set(items.map((x) => x.subject))];
      return this.json(route, { total: items.length, items, subjects: subjs });
    }
    if (table === "rpc/get_student_leaderboard") {
      if (this.opts.leaderboardMissing) {
        return this.json(route, { code: "PGRST202", message: "Could not find the function public.get_student_leaderboard" }, 404);
      }
      const body = JSON.parse(req.postData() || "{}");
      const rows = [
        { rank: 1, student_ref: "m1", display_name: "Meera Nair", class_grade: "11", coins: 420, coin_balance: 420, solved_count: 42, attempted_count: 45, accuracy: 93.3, streak: 6, badge_tier: "gold", is_me: false },
        { rank: 2, student_ref: "a1", display_name: "Asha Verma", class_grade: "10", coins: this.coins, coin_balance: this.coins, solved_count: 120 + this.rewardedQIds.size, attempted_count: 130, accuracy: 89.3, streak: 3, badge_tier: "bronze", is_me: true },
        { rank: 3, student_ref: "r1", display_name: "Ravi Kumar", class_grade: "10", coins: 180, coin_balance: 180, solved_count: 18, attempted_count: 22, accuracy: 81.8, streak: 1, badge_tier: null, is_me: false },
      ].filter((r) => (!body.p_class || body.p_class === "all" || r.class_grade === body.p_class));
      const reRanked = rows.map((r, i) => ({ ...r, rank: i + 1, coins: body.p_timeframe === "week" ? Math.round(r.coins / 10) : r.coins }));
      const q = (body.p_search || "").trim().toLowerCase();
      const filtered = q ? reRanked.filter((r) => r.display_name.toLowerCase().includes(q)) : reRanked;
      return this.json(route, {
        class_filter: body.p_class ?? "all",
        timeframe: body.p_timeframe ?? "all_time",
        total_ranked: reRanked.length,
        total_matching: filtered.length,
        limit: 25,
        offset: 0,
        podium: reRanked.slice(0, 3),
        items: filtered,
        me: reRanked.find((r) => r.is_me) ?? { rank: null, display_name: "Asha Verma", class_grade: "10", coins: 0, coin_balance: 0, solved_count: 0, attempted_count: 0, accuracy: null, streak: 0, is_ranked: false, is_me: true, unranked_reason: "class_mismatch" },
      });
    }

    if (table === "profiles") {
      if (this.opts.coins === null) return this.json(route, { message: "boom" }, 500);
      const row = { coins: this.coins, total_coins_earned: this.totalEarned, full_name: "Asha Verma", school_name: "Green Valley School", class_grade: "10" };
      return this.json(route, one ? row : [row]); // maybeSingle() GETs a list
    }
    if (table === "ncert_questions") {                       // direct read when the backend is down
      this.hit("ncert_db");
      if ((url.searchParams.get("select") || "").includes("question_text")) {
        const qs = this.questions(url).questions.slice(0, 3);
        return route.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json", "content-range": `0-2/12` }, body: JSON.stringify(qs) });
      }
      const rows = [...Array(12)].map(() => ({ chapter: "1. Real Numbers", question_type: "exercise" }))
        .concat([...Array(5)].map(() => ({ chapter: "2. Polynomials", question_type: "example" })));
      return this.json(route, url.searchParams.get("subject")?.includes("Mathematics") ? rows : []);
    }
    if (table === "coin_transactions") {
      this.hit("coin_tx");
      if (this.opts.empty) return this.json(route, []);
      return this.json(route, [
        { id: "t1", user_id: UID, type: "earn", amount: 300, description: "Welcome bonus", contest_id: null, created_at: "2026-10-20T10:00:00Z" },
        { id: "t2", user_id: UID, type: "spend", amount: -50, description: "Old coin shop", contest_id: null, created_at: "2026-10-25T10:00:00Z" },
      ]);
    }
    return this.json(route, one ? {} : []);
  }
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** Elements sticking out past the right edge (not clipped by a scroll / hidden container) + the page width.
 *  Run with isMobile: false — mobile emulation widens the layout viewport to fit, which hides overflow. */
const overflow = (page: Page) => page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  const bad: string[] = [];
  for (const el of Array.from(document.querySelectorAll("body *"))) {
    const r = el.getBoundingClientRect();
    if (!r.width || r.right <= vw + 1) continue;
    let p = el.parentElement, clipped = false;
    while (p && p !== document.body) {
      if (getComputedStyle(p).overflowX !== "visible") { clipped = true; break; }
      p = p.parentElement;
    }
    if (!clipped) bad.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 70)} (${Math.round(r.right)}px)`);
  }
  return { ok: document.documentElement.scrollWidth <= vw && bad.length === 0, report: `scrollWidth ${document.documentElement.scrollWidth} / ${vw}: ${bad.slice(0, 4).join(" | ")}` };
});
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/visual/${name}.png`, fullPage: true });
const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const FAKE = ["Top 20%", "FREE Coins", "Daily login bonus", "Weekly streak bonus", "Code will be sent"];

test.describe("desktop", () => {
  test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test("dashboard: real data only, continue + plan + contests + activity", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/student/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: /, Asha!/ })).toBeVisible();
    await expect(page.getByText("Green Valley School").first()).toBeVisible();
    await expect(nav(page).getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    for (const f of FAKE) await expect(page.getByText(f)).toHaveCount(0);
    // stats: from the feed / coins; average over scored results only (pending one excluded)
    const overview = page.getByRole("region", { name: "Your progress" });
    await expect(overview.getByText("80%")).toBeVisible();
    await expect(overview.getByText("250")).toBeVisible();
    // continue: the in-progress contest attempt; primary CTA resumes it
    await expect(page.getByRole("link", { name: /Continue learning: Algebra Practice Contest/ })).toHaveAttribute("href", "/contest/open0003");
    await expect(page.getByRole("heading", { name: "Sunday Chemistry Mock" })).toBeVisible();
    await expect(page.getByText("Submitted Light & Electricity Test")).toBeVisible();
    await expect(page.getByText("Results soon").first()).toBeVisible();
    await page.getByRole("button", { name: "हिंदी में देखें" }).click();
    await expect(page.getByRole("heading", { name: "आपकी प्रगति" })).toBeVisible();
    await shot(page, "dashboard-1366");
  });

  test("dashboard: school test marks show only for a linked account with results", async ({ page }) => {
    const db = new StudentDb({ testMarks: true });
    await db.install(page);
    await page.goto("/student/dashboard");
    const marks = page.getByTestId("dashboard-test-marks");
    await expect(marks).toBeVisible();
    await expect(marks).toContainText("Physics · Sunday test");
    await expect(marks).toContainText("18/20");
    await expect(marks).toContainText("Absent");
  });

  test("dashboard: no school marks section for an account without results", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/student/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: /, Asha!/ })).toBeVisible();
    await expect(page.getByTestId("dashboard-test-marks")).toHaveCount(0);
  });

  test("practice: class → subject counts → chapter → session; marks are idempotent and survive refresh", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/practice");
    await expect(page.getByRole("heading", { name: "Practice. Improve. Master." })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Class\s*8/ })).toBeDisabled();
    const maths = page.getByRole("button", { name: /Mathematics/ });
    await expect(maths).toContainText("55 questions · 4 chapters");
    await maths.click();
    await expect(page).toHaveURL(/subject=Mathematics/);
    await page.getByLabel("Search chapters").fill("poly");
    await expect(page.getByRole("heading", { name: "Polynomials" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Real Numbers" })).toHaveCount(0);
    await page.getByLabel("Search chapters").fill("");
    await shot(page, "practice-1366");
    await page.getByRole("link", { name: "Practise: Real Numbers" }).click();

    await expect(page.getByRole("heading", { name: /Question 1/ })).toBeVisible();
    await expect(page.getByText("No answer key for this question")).toBeVisible();
    const got = page.getByRole("button", { name: "I got it" });
    await got.dblclick();
    await expect(got).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("region", { name: "This chapter" }).getByText("1", { exact: true }).first()).toBeVisible();

    await page.keyboard.press("ArrowRight");                         // MCQ with verified coin reward
    await expect(page.getByRole("heading", { name: /Question 2/ })).toBeVisible();
    await page.getByLabel(/0\.25/).check();
    await page.getByRole("button", { name: "Submit answer" }).click();
    await expect(page.getByText("Correct!")).toBeVisible();
    await expect(page.getByText("+1 coin earned")).toBeVisible();
    // Navbar balance updated live from 250 -> 251
    await expect(page.getByRole("link", { name: "251 coins — open rewards" })).toBeVisible();

    await page.getByRole("button", { name: "Save question" }).click();
    await expect(page.getByRole("button", { name: "Remove bookmark" })).toBeVisible();

    await page.getByRole("button", { name: "Next", exact: true }).click(); // solved example: answer + failed figure
    await page.getByRole("button", { name: "Show solution & marking points" }).click();
    await expect(page.getByText("HCF = 4")).toBeVisible();
    await expect(page.getByText("The figure couldn't load.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Question \d/ })).toHaveCount(3);   // duplicate row dropped
    await shot(page, "practice-session-1366");

    await page.reload();                                               // URL + server state persist across refresh without double-crediting
    await expect(page.getByRole("heading", { name: /Question 3/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "251 coins — open rewards" })).toBeVisible();
    await page.getByRole("button", { name: "Question 1, got it" }).click();
    await expect(page.getByRole("button", { name: "I got it" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /Question 2/ }).click();
    await expect(page.getByText("Solved earlier · 0 extra coins")).toBeVisible();
    await expect(page.getByText("+1 coin earned")).toHaveCount(0);

    await page.goto("/practice?class=10&subject=Mathematics&tab=saved");
    await expect(page.getByText("Which of these is a rational number?")).toBeVisible();
    await page.goto("/practice?class=10&subject=Mathematics&tab=history");
    await expect(page.getByRole("link", { name: "Resume" })).toBeVisible();
    await page.goto("/practice?class=10&subject=Mathematics");
    await expect(page.getByText(/1 solved|1 got it/)).toBeVisible();
  });

  test("leaderboard: podium, class/timeframe filtering, search, privacy and your standing", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/leaderboard");
    await expect(page.getByRole("heading", { level: 1, name: "Leaderboard" })).toBeVisible();
    await expect(nav(page).getByRole("link", { name: "Leaderboard" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("region", { name: "Your standing" })).toContainText("Rank #2 of 3");
    await expect(page.getByRole("region", { name: "Top performers" }).getByText("Meera Nair")).toBeVisible();
    await shot(page, "leaderboard-1366");

    await page.getByRole("button", { name: "Class 10", exact: true }).click();
    await expect(page.getByRole("region", { name: "Your standing" })).toContainText("Rank #1 of 2");
    await page.getByRole("button", { name: "All Classes", exact: true }).click();

    await page.getByRole("button", { name: "This Week", exact: true }).click();
    await page.getByLabel("Search students").fill("NoSuchStudentXYZ");
    await expect(page.getByText(/No student matches/)).toBeVisible();
    await page.getByRole("button", { name: "Clear search", exact: true }).click();
    await expect(page.getByText("Meera Nair").first()).toBeVisible();
  });

  test("unverified MCQs render selectable options honestly, multi-select & True/False work, and missing-key reports save", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/practice/session?class=10&subject=Mathematics&chapter=Triangles");

    // 1. Unverified MCQ (answer = null) MUST render selectable A-D options + Submit button & record honestly without fake coins!
    await expect(page.getByRole("heading", { name: /Question 1/ })).toBeVisible();
    await expect(page.getByLabel(/30°/)).toBeVisible();
    await page.getByLabel(/30°/).check();
    await page.getByRole("button", { name: "Submit answer" }).click();
    await expect(page.getByText("Answer recorded")).toBeVisible();
    await expect(page.getByText(/verification unavailable/i)).toBeVisible();
    await expect(page.getByText("Explanation not available for this question yet.")).toBeVisible();
    await expect(page.getByText("+1 coin earned")).toHaveCount(0);
    await page.getByRole("button", { name: "Report missing key" }).click();
    await expect(page.getByRole("button", { name: "Reported — thank you" })).toBeVisible();

    // 2. Multi-select MCQ with checkboxes
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Select all options that apply.")).toBeVisible();
    await page.getByLabel(/Pair 1/).check();
    await page.getByLabel(/Pair 3/).check();
    await page.getByRole("button", { name: "Submit answer" }).click();
    await expect(page.getByText("Correct!")).toBeVisible();
    await expect(page.getByText("+1 coin earned")).toBeVisible();

    // 3. Inline (a)-(d) extracted MCQ
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByLabel("7").check();
    await page.getByRole("button", { name: "Submit answer" }).click();
    await expect(page.getByText("Correct!")).toBeVisible();

    // 4. True/False
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByLabel("False").check();
    await page.getByRole("button", { name: "Submit answer" }).click();
    await expect(page.getByText("Correct!")).toBeVisible();
  });

  test("streak calendar, achievement badges & missing-migration leaderboard state work smoothly", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/rewards");
    const badges = page.getByRole("region", { name: "Achievement Badges" });
    await expect(badges).toBeVisible();
    // the server's numbers (120 solved): Bronze unlocked, next milestone Silver — no "0 solved" fallback first
    await expect(badges.getByText(/Next milestone:/)).toContainText("Silver Solver");
    await expect(badges.getByText("Bronze Scholar", { exact: true })).toBeVisible();
    await expect(badges.getByText("Platinum Grandmaster", { exact: true })).toBeVisible();
    await expect(page.getByRole("grid", { name: "Verified daily practice calendar" })).toBeVisible();
    await page.getByRole("button", { name: "Previous month" }).click();
    await page.getByRole("button", { name: "Today" }).click();

    const dbMissing = new StudentDb({ leaderboardMissing: true });
    await dbMissing.install(page);
    await page.goto("/leaderboard");
    await expect(page.getByText("Student Leaderboard is syncing")).toBeVisible();
  });

  test("dashboard: today's student quote, only from the student list", async ({ page }) => {
    const { STUDENT_QUOTES, TEACHER_QUOTES, studentQuoteOfDay } = await import("../../src/lib/dailyQuotes");
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/student/dashboard");
    const el = page.getByTestId("student-quote");
    await expect(el).toBeVisible();
    const quote = (await el.innerText()).replace(/^Today's thought:\s*/, "").trim();
    expect(STUDENT_QUOTES).toContain(quote);
    expect(TEACHER_QUOTES).not.toContain(quote);
    expect(quote).toBe(studentQuoteOfDay());
  });

  test("rewards: while badges load there is a skeleton, never a made-up '0 solved · Bronze next' first", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    // slow achievements call (registered after the mock, so it runs first and then hands over to it)
    await page.route("**/rest/v1/rpc/get_my_achievements", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.fallback();
    });
    await page.goto("/rewards");
    const badges = page.getByRole("region", { name: "Achievement Badges" });
    await expect(badges.getByTestId("badges-loading")).toBeVisible();
    await expect(badges.getByText(/Next milestone:/)).toHaveCount(0);
    await expect(badges.getByText(/0 solved/)).toHaveCount(0);
    await expect(badges.getByText(/Next milestone:/)).toContainText("Silver Solver");
    await expect(badges.getByTestId("badges-loading")).toHaveCount(0);
  });

  test("practice still works when the backend is down (direct read of the question bank)", async ({ page }) => {
    const db = new StudentDb({ backendDown: true });
    await db.install(page);
    await page.goto("/practice?class=10&subject=Mathematics");
    await expect(page.getByRole("button", { name: /Mathematics/ })).toContainText("17 questions · 2 chapters");
    await expect(page.getByText("Count unavailable")).toHaveCount(0);
    await page.getByRole("link", { name: /^Practise: 1\. Real Numbers/ }).click();
    await expect(page.getByRole("heading", { name: /Question 1/ })).toBeVisible();
    await expect(page.getByText("Set 1 of 2 · 12 questions")).toBeVisible();
    expect(db.calls.ncert_db).toBeGreaterThan(0);
  });

  test("rewards: real balance + history, milestones from results, no fake catalogue; /coinshop redirects", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/coinshop");
    await expect(page).toHaveURL(/\/rewards$/);
    await expect(page.getByRole("heading", { name: "Your coin balance" })).toBeVisible();
    await expect(page.getByText("250", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Welcome bonus")).toBeVisible();
    await expect(page.getByText("−50")).toBeVisible();
    // vouchers: real progress from the balance, redeeming off, banned games not offered
    const zomato = page.getByRole("article", { name: "Zomato" });
    await expect(zomato.getByText("250 / 1,000")).toBeVisible();
    await expect(zomato.getByText("750 more coins needed")).toBeVisible();
    await expect(page.getByRole("button", { name: /Redeem/ })).toHaveCount(0);
    await expect(page.getByRole("article", { name: "PUBG" })).toHaveCount(0);
    await page.getByRole("button", { name: "Food", exact: true }).click();
    await expect(page.getByRole("article", { name: "Flipkart" })).toHaveCount(0);
    await expect(zomato).toBeVisible();
    await page.getByRole("button", { name: "All", exact: true }).click();
    for (const f of FAKE) await expect(page.getByText(f)).toHaveCount(0);
    const ms = page.getByRole("region", { name: "Contest milestones" });
    await expect(ms.getByText("Reached")).toHaveCount(2);            // first contest + 75 %+
    await expect(nav(page).getByRole("link", { name: "Rewards" })).toHaveAttribute("aria-current", "page");
    await shot(page, "rewards-1366");
  });

  test("unknown balance is never shown as a number", async ({ page }) => {
    const db = new StudentDb({ coins: null });
    await db.install(page);
    await page.goto("/rewards");
    const heroBalance = page.getByRole("heading", { name: "Your coin balance" }).locator("..");
    await expect(heroBalance.getByText("Balance unavailable right now")).toBeVisible();
    await expect(heroBalance.getByText("100", { exact: true })).toHaveCount(0);
  });

  test("old routes land on the new pages; back / forward keep the active tab", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    for (const [from, to] of [["/practice/zone", /\/practice$/], ["/daily-practice", /\/practice$/], ["/dashboard/coinshop", /\/rewards$/]] as const) {
      await page.goto(from);
      await expect(page).toHaveURL(to);
    }
    await page.goto("/student/dashboard");
    await nav(page).getByRole("link", { name: "Practice" }).click();
    await expect(nav(page).getByRole("link", { name: "Practice" })).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(nav(page).getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    await page.goForward();
    await expect(page).toHaveURL(/\/practice$/);
  });

  test("new student: designed empty states, no invented numbers", async ({ page }) => {
    const db = new StudentDb({ empty: true, coins: 0 });
    await db.install(page, "Neha Gupta");
    await page.goto("/student/dashboard");
    await expect(page.getByText("Nothing in progress")).toBeVisible();
    await expect(page.getByText("No upcoming contests")).toBeVisible();
    await expect(page.getByRole("region", { name: "Your progress" }).getByText("no scored contests yet")).toBeVisible();
    await shot(page, "dashboard-1366-empty");
  });

  test("bilingual PYQ: single init, EN/HI pagination isolation, reload/conflict recovery, saved Hindi, empty Hindi & history badges", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);

    // 1. Fresh EN session: exactly 1 init call + EN pagination excludes HI questions
    await page.goto("/practice?class=12&subject=Accountancy");
    await expect(page.getByRole("button", { name: /Accountancy/ })).toContainText("12 questions · 1 chapter");
    await page.getByRole("link", { name: /Practise: Partnership Basic Concepts|Continue: Partnership Basic Concepts/ }).click();
    await expect(page.getByText("NCERT EN Question 1: Default profit ratio?")).toBeVisible();
    await expect(page.getByText(/हिन्दी पीवाईक्यू प्रश्न/)).toHaveCount(0);
    await expect(page).toHaveURL(/session=sess-acc-en-1/);
    expect(db.startSessionCalls.filter((c) => c.language === "en")).toHaveLength(1);

    // Bookmark EN question q=901, advance to page 2 (Set 2 of 2) -> EN only
    await page.getByRole("button", { name: "Save question" }).click();
    await page.getByRole("button", { name: /^Question 10/ }).click();
    await page.getByRole("button", { name: "Next set", exact: true }).click();
    await expect(page.getByText("Set 2 of 2 · 12 questions")).toBeVisible();
    await expect(page.getByText("English PYQ Question 11: Partnership ratio?")).toBeVisible();
    await expect(page.getByText(/हिन्दी पीवाईक्यू प्रश्न/)).toHaveCount(0);

    // 2. Explicit language switch in session UI -> starts fresh HI session once cleanly
    const callsBeforeSwitch = db.startSessionCalls.length;
    await page.getByRole("radiogroup", { name: "Session language" }).getByRole("radio", { name: /हिन्दी/ }).click();
    await expect(page).toHaveURL(/lang=hi/);
    await expect(page).toHaveURL(/session=sess-acc-hi-2/);
    await expect(page.getByText("Set 1 of 2 · 11 questions")).toBeVisible();
    await expect(page.getByText("हिन्दी पीवाईक्यू प्रश्न 1: साझेदारी लाभ अनुपात?")).toBeVisible();
    await expect(page.getByText(/English PYQ Question/)).toHaveCount(0);
    expect(db.startSessionCalls.length - callsBeforeSwitch).toBe(1);

    // Bookmark HI question q=951, paginate to Set 2 -> HI only
    await page.getByRole("button", { name: "Save question" }).click();
    await page.getByRole("button", { name: /^Question 10/ }).click();
    await page.getByRole("button", { name: "Next set", exact: true }).click();
    await expect(page.getByText("Set 2 of 2 · 11 questions")).toBeVisible();
    await expect(page.getByText("हिन्दी पीवाईक्यू प्रश्न 11: साझेदारी लाभ अनुपात?")).toBeVisible();

    // 3. Reload/resume Hindi session preserves HI
    await page.reload();
    await expect(page).toHaveURL(/lang=hi/);
    await expect(page.getByText("हिन्दी पीवाईक्यू प्रश्न 11: साझेदारी लाभ अनुपात?")).toBeVisible();

    // 4. URL conflict: EN URL opening HI session snaps back to lang=hi; HI URL opening EN session removes lang=hi
    await page.goto("/practice/session?class=12&subject=Accountancy&chapter=Partnership%20Basic%20Concepts&session=sess-acc-hi-2");
    await expect(page).toHaveURL(/lang=hi/);
    await expect(page.getByText("हिन्दी पीवाईक्यू प्रश्न 1: साझेदारी लाभ अनुपात?")).toBeVisible();

    await page.goto("/practice/session?class=12&subject=Accountancy&chapter=Partnership%20Basic%20Concepts&session=sess-acc-en-1&lang=hi");
    await expect(page).not.toHaveURL(/lang=hi/);
    await expect(page.getByText("NCERT EN Question 1: Default profit ratio?")).toBeVisible();

    // 5. History and Continue Practice visibly distinguish Hindi vs English
    await page.goto("/practice?class=12&subject=Accountancy");
    await expect(page.getByRole("region", { name: "Continue practice" }).getByText("हिन्दी (Hindi)")).toBeVisible();
    await page.getByRole("tab", { name: "Practice History" }).click();
    await expect(page.getByText("हिन्दी (Hindi)").first()).toBeVisible();
    await expect(page.getByText("English").first()).toBeVisible();

    // 6. Saved Hindi PYQ playback opens HI-only bookmarked session cleanly
    await page.getByRole("tab", { name: /Saved Questions/ }).click();
    await expect(page.getByRole("link", { name: /Practise saved \(Hindi\)/ })).toBeVisible();
    await page.getByRole("link", { name: /Practise saved \(Hindi\)/ }).click();
    await expect(page).toHaveURL(/bookmarked=1/);
    await expect(page).toHaveURL(/lang=hi/);
    await expect(page.getByText("हिन्दी पीवाईक्यू प्रश्न 1: साझेदारी लाभ अनुपात?")).toBeVisible();
    await expect(page.getByText("NCERT EN Question")).toHaveCount(0);

    // 7. Empty Hindi chapter & no ghost zero-question session + disabled empty subject card in Browse HI
    await page.goto("/practice?class=10&subject=Mathematics&lang=hi");
    await expect(page.getByRole("button", { name: /^Science/ })).toBeDisabled();
    await expect(page.getByText("No Hindi questions available for Mathematics yet")).toBeVisible();

    await page.goto("/practice/session?class=10&subject=Mathematics&chapter=Triangles&lang=hi");
    await expect(page.getByText("No Hindi questions in this chapter")).toBeVisible();
    await expect(page).toHaveURL(/lang=hi/);
    await expect(page).not.toHaveURL(/session=/);
    await expect.poll(() => db.extraSessions.has("sess-tri-hi")).toBe(false);

    // Clicking Switch to English transitions cleanly to EN session
    await page.getByRole("button", { name: "Switch to English" }).click();
    await expect(page).not.toHaveURL(/lang=hi/);
    await expect(page.getByText("Right angle triangle vertex angle when sec A = 2?")).toBeVisible();
  });
});

test.describe("student account routing", () => {
  // a desktop browser: the login page opens on email there (phones start on WhatsApp OTP)
  test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1,
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36" });

  test("a student who signs in again lands on the student dashboard, never the teacher one", async ({ page }) => {
    const db = new StudentDb({ signedOut: true });
    await db.install(page);
    // a person's browser: the login form asks automated browsers (navigator.webdriver) for a human check
    await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
    await page.goto("/login");
    await page.getByRole("button", { name: /Student account/ }).click();
    await page.getByLabel(/^Email/).first().fill("asha@example.com");
    await page.getByLabel(/^Password/).first().fill("secret-pass-1");
    await page.waitForTimeout(2500); // the login form's bot check flags instant submits
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/student\/dashboard$/);
    await expect(page.getByRole("heading", { level: 1, name: /, Asha!/ })).toBeVisible();
    await page.goto("/dashboard");                                   // typing the teacher URL bounces back
    await expect(page).toHaveURL(/\/student\/dashboard$/);
  });

  test("school portal is for access codes; students without one are sent to their own account", async ({ page }) => {
    const db = new StudentDb({ signedOut: true });
    await db.install(page);
    await page.goto("/student");
    await expect(page.getByText(/school, college or institute/)).toBeVisible();
    await page.getByRole("link", { name: "Create a student account" }).click();
    await expect(page).toHaveURL(/\/signup\?role=student$/);
    await page.goto("/login");
    await page.getByRole("link", { name: "Open the student portal" }).click();
    await expect(page).toHaveURL(/\/student$/);
  });
});

test.describe("flashcards + notes", () => {
  test.use({ viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test("flashcards: class → subject → deck; flip, K marks + advances, card note lands in My notes", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/dashboard/flashcards");
    await expect(page.getByRole("heading", { level: 1, name: "Recall it. Remember it." })).toBeVisible();
    for (const f of ["4.9", "10k+", "Community Notes", "Gamified", "Student Mode"]) await expect(page.getByText(f)).toHaveCount(0);
    await expect(nav(page).getByRole("link", { name: "Flashcards" })).toHaveAttribute("aria-current", "page");
    const sci = page.getByRole("button", { name: /Science/ });
    await expect(sci).toContainText("139 cards · 13 chapters");
    await sci.click();
    await expect(page).toHaveURL(/subject=Science/);
    await page.screenshot({ path: "test-results/visual/flashcards-1366.png", fullPage: true });
    await page.getByRole("link", { name: /^Study: Chemical Reactions/ }).click();

    await expect(page.getByText("Card 1 of")).toBeVisible();
    await page.getByRole("button", { name: "Show the answer" }).click();
    await expect(page.getByText("Answer", { exact: true })).toBeVisible();
    await page.keyboard.press("k");
    await expect(page.getByText("Card 2 of")).toBeVisible();
    await expect(page.getByText(/1 of \d+ known/)).toBeVisible();
    await page.getByRole("textbox", { name: "My note for this card" }).fill("Balanced equation = same atoms both sides");
    await expect(page.getByRole("status").filter({ hasText: /^Saved on this device$/ })).toBeVisible();
    await page.screenshot({ path: "test-results/visual/flashcard-deck-1366.png", fullPage: true });
    await page.reload();
    await expect(page.getByText("Card 2 of")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "My note for this card" })).toHaveValue("Balanced equation = same atoms both sides");

    await page.goto("/notes?filter=flashcards");
    await expect(page.getByText("Balanced equation = same atoms both sides")).toBeVisible();
    await page.getByRole("link", { name: "Open card" }).click();
    await expect(page).toHaveURL(/flashcards\/deck\?class=10&subject=Science&chapter=1&card=1/);

    await page.goto("/dashboard/flashcards/Science/1");                 // old URL
    await expect(page).toHaveURL(/flashcards\/deck\?class=9&subject=Science&chapter=1/);
  });

  test("notes: write, search, pin, delete with confirmation; no app-wide dark mode", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/notes");
    await expect(page.getByText("No notes yet")).toBeVisible();
    await page.getByRole("button", { name: "New note" }).click();
    await page.getByLabel("Title", { exact: true }).fill("Ohm's law");
    await page.getByLabel("Class", { exact: true }).selectOption("10");
    await page.getByLabel("Subject", { exact: true }).fill("Science");
    await page.getByLabel("Note", { exact: true }).fill("V = IR. Resistance in ohms.");
    await page.getByLabel(/Tags/).fill("formula, revise");
    await page.getByRole("button", { name: "Save note" }).click();
    await page.getByRole("button", { name: "New note" }).click();
    await page.getByLabel("Title", { exact: true }).fill("Algebra identities");
    await page.getByLabel("Note", { exact: true }).fill("(a+b)^2 = a^2 + 2ab + b^2");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByRole("heading", { name: "Ohm's law" })).toBeVisible();
    await expect(page.getByText("#formula")).toBeVisible();
    await page.getByLabel("Search notes").fill("ohms");
    await expect(page.getByRole("heading", { name: "Algebra identities" })).toHaveCount(0);
    await page.getByLabel("Search notes").fill("");
    await page.getByRole("button", { name: "Pin Algebra identities" }).click();
    await page.getByRole("tab", { name: /Pinned/ }).click();
    await expect(page.getByRole("heading", { name: "Ohm's law" })).toHaveCount(0);
    await page.getByRole("tab", { name: /All/ }).click();
    await page.screenshot({ path: "test-results/visual/notes-1366.png", fullPage: true });
    await page.getByRole("button", { name: "Delete Ohm's law" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByRole("heading", { name: "Ohm's law" })).toBeVisible();
    await page.getByRole("button", { name: "Delete Ohm's law" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ohm's law" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(false);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Algebra identities" })).toBeVisible();
  });
});

test.describe("phone (Pixel 5)", () => {
  test("one compact nav with a menu; pages stack without sideways scroll", async ({ page }) => {
    const db = new StudentDb();
    await db.install(page);
    await page.goto("/student/dashboard");
    await page.getByRole("button", { name: "Open menu" }).click();
    for (const l of ["Dashboard", "Contests", "Practice", "Leaderboard", "Flashcards", "Notes", "Rewards"]) await expect(page.getByRole("menuitem", { name: l })).toBeVisible();
    await page.getByRole("menuitem", { name: "Practice" }).click();
    await expect(page).toHaveURL(/\/practice$/);
    expect(await noSideScroll(page)).toBe(true);
    await shot(page, "practice-393");
    await page.goto("/rewards");
    await shot(page, "rewards-393");
    await page.goto("/student/dashboard");
    await shot(page, "dashboard-393");
    await page.goto("/dashboard/flashcards?class=10&subject=Science");
    await shot(page, "flashcards-393");
    await page.goto("/notes");
    await shot(page, "notes-393");
  });
});

test.describe("widths", () => {
  test.use({ isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
  for (const width of [320, 360, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
    test(`dashboard, practice, rewards at ${width}px: no sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const db = new StudentDb();
      await db.install(page);
      for (const [path, heading] of [["/student/dashboard", /, Asha!/], ["/practice?class=10&subject=Mathematics", /Practice\. Improve/], ["/leaderboard", /Leaderboard/], ["/rewards", /Your coin balance/],
        ["/dashboard/flashcards?class=10&subject=Science", /Recall it/], ["/notes", /Your notes, in one place/]] as const) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
        if (path.startsWith("/practice")) await expect(page.getByRole("heading", { name: "Real Numbers" })).toBeVisible();
        const o = await overflow(page);
        expect(o.ok, `${path} @ ${width}px — ${o.report}`).toBe(true);
        if ([320, 768, 1440].includes(width)) await shot(page, `${path.split("?")[0].replace(/\//g, "_").replace(/^_/, "")}-${width}`);
      }
    });
  }
});
