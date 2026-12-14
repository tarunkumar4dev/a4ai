import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

const MOCK_URL = "http://mock.supabase.local";
const ADMIN_UID = "aaaaaaaa-1111-4111-8111-111111111111";
const STUDENT_UID = "bbbbbbbb-2222-4222-8222-222222222222";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

function makeSession(uid: string, email: string, role: string, name: string) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: uid, role: "authenticated", aud: "authenticated", exp })}.sig`;
  return {
    access_token: jwt,
    refresh_token: "r1",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id: uid,
      aud: "authenticated",
      role: "authenticated",
      email,
      user_metadata: { full_name: name, role },
      app_metadata: { provider: "email", role },
      created_at: "2026-10-01T00:00:00Z",
    },
  };
}

test.describe("NCERT Answer-Key Import Pipeline & Student Practice Integration", () => {
  test("Admin Answer-Key Importer previews answers_batch1.json, detects review_required & skips overwrite by default", async ({
    context,
    page,
  }) => {
    const batchPath = path.resolve(process.cwd(), "answers/answers_batch1.json");
    const rawBatch = JSON.parse(fs.readFileSync(batchPath, "utf-8"));
    const adminSession = JSON.stringify(makeSession(ADMIN_UID, "admin@a4ai.in", "admin", "Platform Admin"));

    await context.addInitScript(([s]) => {
      localStorage.setItem("a4ai.auth.token", s);
    }, [adminSession]);

    let lastImportPayload: Record<string, unknown> | null = null;
    await context.route(`${MOCK_URL}/**`, async (route) => {
      if (route.request().method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers: CORS });
      }
      const url = new URL(route.request().url());
      const p = url.pathname;
      const json = (body: unknown) =>
        route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });

      if (p.endsWith("/rpc/get_my_access")) {
        return json([
          {
            institute_id: null,
            institute_name: null,
            primary_role: "admin",
            home_route: "/dashboard",
            hod_department_ids: [],
            proctor_section_ids: [],
            teaching_batch_ids: [],
          },
        ]);
      }
      if (p.endsWith("/rpc/get_my_answer_key_admin_status")) {
        return json({ authorized: true, role: "admin" });
      }
      if (p.endsWith("/rpc/admin_get_ncert_answer_key_stats")) {
        return json({
          total_keys: 1,
          verified_keys: 0,
          model_generated_keys: 1,
          review_required_keys: 0,
          recent_batches: [],
        });
      }
      if (p.endsWith("/rpc/admin_preview_ncert_answer_keys")) {
        const questions = rawBatch.answers.map((a: { question_id: number; answer_type: string }) => ({
          id: a.question_id,
          class_grade: "10",
          subject: "Science",
          chapter: "Light Reflection and Refraction",
          question_number: `Q${a.question_id}`,
          question_text: `Mock NCERT question #${a.question_id}`,
          question_type: a.answer_type === "mcq" ? "exercise" : "intext",
          difficulty: "medium",
          options: a.answer_type === "mcq" ? ["Water", "Glass", "Plastic", "Clay"] : [],
          existing_bank_answer: null,
          quality_status: null,
        }));
        const existing_keys = [
          {
            id: "existing-k-1",
            question_id: 1,
            answer_type: "diagram",
            correct_option: null,
            correct_options: [],
            correct_answer: "Existing key for spoon activity",
            verification_status: "verified",
            review_required: false,
            review_reason: null,
            confidence: 0.99,
            import_batch_id: "b-old",
            updated_at: "2026-11-27T12:00:00Z",
          },
        ];
        return json({ questions, existing_keys });
      }
      if (p.endsWith("/rpc/admin_import_ncert_answer_keys")) {
        lastImportPayload = route.request().postDataJSON() as Record<string, unknown>;
        const recs = Array.isArray(lastImportPayload?.p_records) ? lastImportPayload.p_records : [];
        return json({
          ok: true,
          batch_id: "batch-e2e-1",
          total_records: recs.length,
          valid_records: recs.length,
          inserted_count: recs.length,
          overwritten_count: 0,
          skipped_count: 0,
          rejected_count: 0,
          rejected_records: [],
        });
      }
      if (p.endsWith("/auth/v1/user")) {
        return json(JSON.parse(adminSession).user);
      }
      return json([]);
    });

    await context.route((u) => !["localhost", "127.0.0.1", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());

    await page.goto("/admin/answer-keys");
    await expect(page.getByText("NCERT Answer-Key JSON Importer")).toBeVisible();

    await page.locator('input[type="file"]').setInputFiles(batchPath);

    await expect(page.getByText("Total records in file")).toBeVisible();
    await expect(page.getByText("Existing answer keys")).toBeVisible();
    await expect(page.getByText("Import 99 Record(s)")).toBeVisible();

    await page.getByRole("button", { name: "Review (1)" }).click();
    await expect(page.getByRole("cell", { name: "97", exact: true })).toBeVisible();
    await page.getByTitle("Inspect original question & proposed answer").first().click();
    await expect(page.getByText("Original NCERT Question (Preserved Unchanged)")).toBeVisible();
    await expect(page.getByText("Proposed Imported Answer Key")).toBeVisible();

    await page.getByRole("button", { name: "Import 99 Record(s)" }).click();
    await expect(page.getByRole("dialog", { name: "Confirm database import" })).toBeVisible();
    await page.getByRole("button", { name: "Confirm & Commit Batch" }).click();
    await expect(page.getByText(/Import complete \(99 inserted/i)).toBeVisible();
    expect(lastImportPayload?.p_overwrite).toBe(false);
  });

  test("Student Practice renders numerical unit input, solution steps & honest unverified AI notice", async ({
    context,
    page,
  }) => {
    const studentSession = JSON.stringify(makeSession(STUDENT_UID, "student@a4ai.in", "student", "Asha Verma"));
    await context.addInitScript(([s]) => {
      localStorage.setItem("a4ai.auth.token", s);
    }, [studentSession]);

    await context.route(`${MOCK_URL}/**`, async (route) => {
      if (route.request().method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers: CORS });
      }
      const p = new URL(route.request().url()).pathname;
      const json = (body: unknown) =>
        route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });

      if (p.endsWith("/rpc/get_my_access")) {
        return json([
          {
            institute_id: null,
            institute_name: null,
            primary_role: "none",
            home_route: "/student/dashboard",
            hod_department_ids: [],
            proctor_section_ids: [],
            teaching_batch_ids: [],
          },
        ]);
      }
      if (p.endsWith("/rpc/get_my_coin_summary")) {
        return json({ balance: 0, total_earned: 0, ledger_net: 0, practice_coins: 0, practice_solved: 0 });
      }
      if (p.endsWith("/rpc/start_or_resume_practice_session")) {
        return json({
          id: "sess-ak-1",
          class_grade: "10",
          subject: "Science",
          chapter: "Light Reflection and Refraction",
          status: "in_progress",
          total_questions: 1,
          attempted_count: 0,
          correct_count: 0,
          incorrect_count: 0,
          skipped_count: 0,
          coins_earned: 0,
          accuracy: null,
          current_page: 0,
          current_index: 0,
          started_at: "2026-11-28T10:00:00Z",
          last_activity_at: "2026-11-28T10:00:00Z",
          completed_at: null,
        });
      }
      if (p.endsWith("/rpc/get_practice_questions")) {
        return json({
          total: 1,
          hasMore: false,
          questions: [
            {
              id: 8,
              question_number: "Q8",
              question_text: "Find the focal length of a convex mirror whose radius of curvature is 20 cm.",
              question_type: "intext",
              difficulty: "easy",
              options: [],
              answer: null,
              explanation: null,
              solution_steps: [],
              marking_points: [],
              answer_mode: "numerical",
              source_answer_type: "numerical",
              is_verifiable: true,
              has_answer_key: true,
              key_verification_status: "model_generated",
              coin_eligible: false,
              review_required: false,
              unit: "cm",
            },
          ],
        });
      }
      if (p.endsWith("/rpc/submit_practice_answer")) {
        return json({
          ok: true,
          idempotent_replay: false,
          locked: true,
          attempt_id: "att-8",
          answer_mode: "numerical",
          is_verifiable: true,
          coin_eligible: false,
          key_verification_status: "model_generated",
          review_required: false,
          verification_status: "correct",
          is_correct: true,
          correct_index: null,
          correct_indices: [],
          selected_options: [],
          answer: "10 cm",
          explanation: "Focal length equals half the radius of curvature.",
          solution_steps: ["Given R = +20 cm", "f = R / 2 = +10 cm"],
          marking_points: ["Formula f = R/2", "Correct answer 10 cm"],
          unit: "cm",
          tolerance: 0,
          coins_awarded: 0,
          already_rewarded: false,
          revealed_before_submit: false,
          new_balance: 0,
          total_coins_earned: 0,
          newly_unlocked_badges: [],
        });
      }
      if (p.endsWith("/rpc/get_my_practice_summary")) {
        return json({ got: 0, review: 0, streak: 0, practice_coins: 0, week: [], by_subject: [] });
      }
      if (p.endsWith("/auth/v1/user")) {
        return json(JSON.parse(studentSession).user);
      }
      return json([]);
    });

    await context.route((u) => !["localhost", "127.0.0.1", "mock.supabase.local"].includes(u.hostname), (r) => r.abort());

    await page.goto("/practice/session?class=10&subject=Science&chapter=Light%20Reflection%20and%20Refraction");
    await expect(page.getByText("Unit: cm")).toBeVisible();
    await expect(page.getByText("Step-by-step solution")).not.toBeVisible();

    await page.getByLabel("Your numerical answer").fill("10 cm");
    await page.getByRole("button", { name: "Submit answer" }).click();

    await expect(page.getByText("Correct!")).toBeVisible();
    await expect(page.getByText(/pending independent verification/i)).toBeVisible();
    await expect(page.getByText("Step-by-step solution")).toBeVisible();
    await expect(page.getByText("f = R / 2 = +10 cm")).toBeVisible();
    await expect(page.getByText("Marking scheme points")).toBeVisible();
  });
});
