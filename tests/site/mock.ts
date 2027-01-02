// Nothing leaves the machine: the mock Supabase answers with empty data, every other host is blocked.
import type { Page } from "@playwright/test";

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

export async function offline(page: Page) {
  await page.route(u => u.hostname !== "localhost", r => r.abort());
  await page.route("http://mock.supabase.local/**", r => r.fulfill(r.request().method() === "OPTIONS"
    ? { status: 204, headers: cors }
    : { status: 200, headers: { ...cors, "content-type": "application/json" }, body: r.request().url().includes("/functions/") ? "{\"taken\":[]}" : "[]" }));
}
