// deno test supabase/functions/parent-pdf/logic_test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handle, type Deps } from "./logic.ts";

const TOKEN = "a".repeat(22);
const PATH = `t1/s1/sh1/rendered/parent_${"b".repeat(64)}.pdf`;
const signed: [string, number][] = [];
const deps = (over: Partial<Deps> = {}): Deps => ({
  find: () => Promise.resolve(PATH),
  sign: (path, seconds) => { signed.push([path, seconds]); return Promise.resolve("https://files/x?token=fresh"); },
  ...over,
});
const post = (body: unknown) => new Request("https://f/parent-pdf", { method: "POST", body: JSON.stringify(body) });

Deno.test("a live link gets a fresh 60 s URL that is not cached", async () => {
  signed.length = 0;
  const res = await handle(post({ token: TOKEN }), deps());
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("cache-control"), "no-store");
  assertEquals(await res.json(), { url: "https://files/x?token=fresh" });
  assertEquals(signed, [[PATH, 60]]);
});

Deno.test("revoked, unknown or malformed tokens are 404 and nothing is signed", async () => {
  signed.length = 0;
  for (const res of [
    await handle(post({ token: TOKEN }), deps({ find: () => Promise.resolve(null) })),
    await handle(post({ token: "short" }), deps()),
    await handle(post({}), deps()),
    await handle(new Request("https://f/parent-pdf", { method: "POST", body: "not json" }), deps()),
    await handle(post({ token: TOKEN }), deps({ find: () => Promise.resolve("t1/s1/sheets/sh1/p1.jpg") })),
  ]) {
    assertEquals(res.status, 404);
    await res.body?.cancel();
  }
  assertEquals(signed, []);
});

Deno.test("a missing file is 404, a failing database or storage is 503", async () => {
  const gone = await handle(post({ token: TOKEN }), deps({ sign: () => Promise.resolve(null) }));
  assertEquals(gone.status, 404);
  await gone.body?.cancel();
  const down = await handle(post({ token: TOKEN }), deps({ find: () => Promise.reject(new Error("db down")) }));
  assertEquals(down.status, 503);
  assertEquals(await down.json(), { error: "unavailable" });
});

Deno.test("CORS preflight is allowed, other methods are not", async () => {
  const pre = await handle(new Request("https://f/parent-pdf", { method: "OPTIONS" }), deps());
  assertEquals(pre.status, 204);
  assertEquals(pre.headers.get("access-control-allow-origin"), "*");
  const get = await handle(new Request("https://f/parent-pdf"), deps());
  assertEquals(get.status, 405);
  await get.body?.cancel();
});
