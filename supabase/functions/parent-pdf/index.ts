// supabase/functions/parent-pdf/index.ts
//
// POST {token} → {url}: a 60 s signed download URL for a parent link that has no expiry (migration 75).
// Public on purpose (verify_jwt = false): parents have no account, the 122-bit link token is the credential,
// the same as resolve_parent_pdf_link. Links made before 75 carry their own signed URL and never come here.
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
// Deploy: supabase functions deploy parent-pdf --no-verify-jwt
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { handle } from "./logic.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

Deno.serve((req) =>
  handle(req, {
    async find(token) {
      const { data, error } = await admin.from("parent_pdf_links").select("path")
        .eq("token", token).is("signature", null).gt("expires_at", new Date().toISOString()).maybeSingle();
      if (error) throw new Error(error.message);
      return data?.path ?? null;
    },
    async sign(path, seconds) {
      const { data, error } = await admin.storage.from("answer-sheets")
        .createSignedUrl(path, seconds, { download: "checked-answer-sheet.pdf" });
      if (error) {
        if (/not.?found/i.test(error.message)) return null;
        throw new Error(error.message);
      }
      return data.signedUrl;
    },
  }));
