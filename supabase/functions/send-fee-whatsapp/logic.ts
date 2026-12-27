// supabase/functions/send-fee-whatsapp/logic.ts — pure parts of the fee sender (no network, no env): which template
// a message uses, the Meta request body, and whether a Meta error is worth retrying. Tested in logic_test.ts.

export type FeeKind = "reminder" | "receipt" | "reversal" | "weekly_summary";
export interface FeeMessage { id: string; kind: FeeKind; to_phone: string; payload: { template?: string; params?: string[]; text?: string; receipt_token?: string } }
export interface Templates { reminder?: string; receipt?: string; reversal?: string; weekly_summary?: string; lang: string; siteUrl: string }

/** Meta template request for one outbox row, or the reason it can't be sent (a config problem — not retried). */
export function buildRequest(m: FeeMessage, t: Templates): { body: Record<string, unknown> } | { error: string } {
  const name = t[m.kind];
  if (!name) return { error: `WhatsApp template for "${m.kind}" is not configured (FEE_WA_TEMPLATE_${m.kind.toUpperCase()})` };
  if (!/^[0-9]{11,15}$/.test(m.to_phone)) return { error: "invalid phone number" };
  const params = (m.payload.params ?? []).map((p) => ({ type: "text", text: String(p).slice(0, 900) || "-" }));
  const components: Record<string, unknown>[] = [{ type: "body", parameters: params }];
  // receipt: the template's URL button ends with {{1}} = the receipt link token
  if (m.kind === "receipt" && m.payload.receipt_token) {
    components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: m.payload.receipt_token }] });
  }
  return {
    body: {
      messaging_product: "whatsapp",
      to: m.to_phone,
      type: "template",
      template: { name, language: { code: t.lang }, components },
    },
  };
}

/**
 * Meta / network failure → retry or not. Retried (the outbox does 2 retries, 1 min and 5 min apart): network
 * errors, 5xx, throughput / rate limits. Final: bad token / permissions, template problems, number not on
 * WhatsApp, recipient not allowed (test numbers), invalid parameters.
 */
export function isRetryable(httpStatus: number | null, metaCode: number | undefined): boolean {
  if (httpStatus === null) return true;                              // network / timeout
  if (metaCode !== undefined) {
    if ([130429, 131048, 131056, 131000, 131016, 2, 4, 80007].includes(metaCode)) return true;
    if ([190, 10, 200, 100, 131026, 131030, 131047, 131051, 131052, 131053].includes(metaCode)) return false;
    if (metaCode >= 132000 && metaCode < 133000) return false;        // template errors
  }
  return httpStatus >= 500 || httpStatus === 429;
}

/** For logs: never the full number. */
export const mask = (phone: string) => `******${phone.slice(-4)}`;
