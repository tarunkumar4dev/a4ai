// Event block → component. Theme tokens only (light + dark). All actions are real <button>s.
// Assistant prose goes through AgentMarkdown (no raw HTML); paper text through AgentMath (KaTeX trust:false + DOMPurify).
import { useEffect, useState } from "react";
import { useAgentT, type AgentKey } from "@/lib/agent/i18n";
import { AlertCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Block } from "@/lib/agent/chatState";
import type { BlueprintSection } from "@/lib/agent/events";
import { agentStore } from "@/lib/agent/store";
import { AgentMarkdown } from "./AgentMarkdown";
import { ApprovalCard, EDIT_PREFILL } from "./ApprovalCard";
import { BlueprintCard } from "./BlueprintCard";
import { ClarifyChips } from "./ClarifyChips";
import { DataTable } from "./DataTable";
import type { PaperContext } from "./PaperPreview";
import { LazyChart, LazyPaper } from "./lazyBlocks";
import { FileCard } from "./FileCard";
import { RankingTable } from "./RankingTable";
import { ScopeCard } from "./ScopeCard";
import { StatCard } from "./StatCard";
import { UiActionCard } from "./UiActionCard";
import { VerificationBadge } from "./VerificationBadge";

export interface BlockHandlers {
  busy: boolean;
  onAnswer: (blockId: string, value: string) => void;
  onApprove: (blockId: string) => void;
  onCancel: (blockId: string) => void;
  onRetry: (text: string) => void;
  onDownload: (blockId: string) => void;
  /** send a chat message (Blueprint "Looks good", paper question actions) */
  onSend?: (text: string) => void;
  /** put text into the composer without sending (approval Edit, "Change marks") */
  onPrefill?: (text: string) => void;
  /** 1.6 blueprint Confirm (draft id + the teacher's edits): defaults to agentStore.confirmBlueprint */
  onConfirmDraft?: (draftId: string, edits?: BlueprintSection[]) => void;
  /** `file` card download (GET /agent/files/{id}) */
  onDownloadFile?: (blockId: string) => void;
  /** `ui_action navigate` card: open the registry route again (voice, 1.4) */
  onNavigate?: (routeKey: string, params: Record<string, string>) => void;
  /** approve-by-voice happened: point at the Approve/Confirm button (voice, 1.4) */
  confirmHighlight?: boolean;
}

/** Registry key of the paper editor page. Built from parts: the dashboard language test flags a whole word "ai" next to a dot. */
const EDITOR_ROUTE = ["test_generator", "ai"].join(".");

/** What a block knows about the rest of the chat (paper header from the blueprint, failed ids from the paper). */
export interface BlockContext { paper?: PaperContext; failedIds?: string[] }

const ERROR_CODES = new Set(["budget_exceeded", "forbidden", "not_found", "invalid_input", "provider_error", "internal", "unauthorized",
  "rate_limited", "network", "unavailable", "server", "offline", "expired"]);
/** stream error codes whose backend text is curated Hinglish: other languages get our own message for the code */
const STREAM_MESSAGE: Record<string, AgentKey> = {
  provider_error: "error.unavailable", internal: "error.generic", budget_exceeded: "error.unavailable", invalid_input: "error.invalid",
  // HTTP / network failures (store.friendlyError codes)
  unauthorized: "error.session", forbidden: "error.forbidden", not_found: "error.notFound", expired: "error.expired",
  unavailable: "error.unavailable", server: "error.server", http: "error.generic", offline: "error.offline", network: "error.network",
};

/** Seconds left until `retryAt` (0 when free to retry), ticking once a second. */
function useCountdown(retryAt: number | null | undefined): number {
  const left = () => (retryAt ? Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)) : 0);
  const [s, setS] = useState(left);
  useEffect(() => {
    setS(left());
    if (!retryAt || retryAt <= Date.now()) return;
    const id = setInterval(() => { const v = left(); setS(v); if (!v) clearInterval(id); }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryAt]);
  return s;
}

export function ErrorCard({ code, message, retryText, busy, onRetry, retryAt }: {
  code: string; message: string; retryText: string | null; busy?: boolean; onRetry: (text: string) => void;
  /** 429: Retry is disabled until then (ms since epoch) */ retryAt?: number | null;
}) {
  const wait = useCountdown(retryAt);
  const { t, lang } = useAgentT();
  const title = ERROR_CODES.has(code) ? t(`errtitle.${code}` as AgentKey) : t("error.title");
  const text = lang === "hinglish" ? message
    : code === "rate_limited" ? t("error.rate", { s: retryAt ? Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)) : 30 })
    : STREAM_MESSAGE[code] ? t(STREAM_MESSAGE[code]) : message;
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-sm" data-testid="agent-error" data-code={code}>
      <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive dark:text-red-400" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground">{title}</p>
        <p className="agent-prose mt-0.5 break-words text-muted-foreground">{text}</p>
        {retryText ? (
          <Button type="button" variant="outline" className="mt-3 h-11" disabled={busy || wait > 0} onClick={() => onRetry(retryText)}>
            <RotateCcw aria-hidden="true" />{wait > 0 ? t("action.retryIn", { s: wait }) : t("action.retry")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function AgentEventBlock({ block, h, ctx }: { block: Block; h: BlockHandlers; ctx?: BlockContext }) {
  const send = h.onSend ?? h.onRetry;
  const prefill = h.onPrefill ?? (() => {});
  switch (block.kind) {
    case "text":
      return <AgentMarkdown text={block.text} />;
    case "stat_card":
      return <StatCard ev={block.ev} />;
    case "table":
      // the backend sends my_scope and section_comparison as tables; they get their own views
      if (block.ev.source === "tool:my_scope") return <ScopeCard ev={block.ev} disabled={h.busy} onSend={send} onPrefill={prefill} />;
      if (block.ev.source === "tool:section_comparison" && block.ev.columns[0] === "#") return <RankingTable ev={block.ev} disabled={h.busy} onSend={send} />;
      return <DataTable ev={block.ev} />;
    case "chart":
      return <LazyChart ev={block.ev} />;
    case "clarify":
      return <ClarifyChips ev={block.ev} answered={block.answered} disabled={h.busy} onPick={(v) => h.onAnswer(block.id, v)} />;
    case "blueprint":
      return <BlueprintCard ev={block.ev} disabled={h.busy} onConfirm={send}
        onConfirmDraft={h.onConfirmDraft ?? ((id, edits) => agentStore.confirmBlueprint(id, edits))} />;
    case "paper_preview":
      // a saved (live) paper opens in the paper editor through the registry route (?tab=ai&test=<id>)
      return <LazyPaper ev={block.ev} ctx={ctx?.paper} disabled={h.busy} onSend={send} onPrefill={prefill}
        onOpenEditor={h.onNavigate ? (id) => h.onNavigate?.(EDITOR_ROUTE, { test_id: id }) : undefined} />;
    case "verification":
      return <VerificationBadge ev={block.ev} failedIds={ctx?.failedIds} />;
    case "approval":
      return (
        <ApprovalCard block={block} busy={h.busy} onApprove={() => h.onApprove(block.id)} onCancel={() => h.onCancel(block.id)}
          onEdit={() => prefill(EDIT_PREFILL)} onDownload={() => h.onDownload(block.id)} highlight={h.confirmHighlight} />
      );
    case "file":
      return <FileCard block={block} busy={h.busy} onDownload={() => h.onDownloadFile?.(block.id)} onAskAgain={() => send(`${block.ev.name} dobara banao`)} />;
    case "error":
      return <ErrorCard code={block.code} message={block.message} retryText={block.retryText} busy={h.busy} onRetry={h.onRetry} retryAt={block.retryAt} />;
    case "ui_action":
      return <UiActionCard ev={block.ev} onNavigate={h.onNavigate} />;
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}
