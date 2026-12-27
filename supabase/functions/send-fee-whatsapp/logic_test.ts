// deno test supabase/functions/send-fee-whatsapp/logic_test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildRequest, isRetryable } from "./logic.ts";

const T = { reminder: "fee_reminder_v1", receipt: "fee_receipt_v1", lang: "hi", siteUrl: "https://www.a4ai.in" };

Deno.test("reminder → body params in order", () => {
  const r = buildRequest({ id: "1", kind: "reminder", to_phone: "919811122233", payload: { params: ["Mr Sharma", "Aman Dec ₹1,000", "₹1,000", "EB"] } }, T);
  if ("error" in r) throw new Error(r.error);
  const tpl = r.body.template as { name: string; language: { code: string }; components: { parameters: { text: string }[] }[] };
  assertEquals(tpl.name, "fee_reminder_v1");
  assertEquals(tpl.language.code, "hi");
  assertEquals(tpl.components[0].parameters.map((p) => p.text), ["Mr Sharma", "Aman Dec ₹1,000", "₹1,000", "EB"]);
});

Deno.test("receipt adds the link button", () => {
  const r = buildRequest({ id: "1", kind: "receipt", to_phone: "919811122233", payload: { params: ["a"], receipt_token: "tok123" } }, T);
  if ("error" in r) throw new Error(r.error);
  const comps = (r.body.template as { components: { type: string }[] }).components;
  assertEquals(comps.map((c) => c.type), ["body", "button"]);
});

Deno.test("missing template is a config error", () => {
  const r = buildRequest({ id: "1", kind: "weekly_summary", to_phone: "919811122233", payload: {} }, T);
  assertEquals("error" in r, true);
});

Deno.test("retry rules", () => {
  assertEquals(isRetryable(null, undefined), true);
  assertEquals(isRetryable(500, undefined), true);
  assertEquals(isRetryable(400, 130429), true);
  assertEquals(isRetryable(400, 131026), false);
  assertEquals(isRetryable(400, 132001), false);
  assertEquals(isRetryable(401, 190), false);
  assertEquals(isRetryable(400, undefined), false);
});
