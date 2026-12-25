// "Invite student" — restored from origin/main (TeacherDashboardPage's invite modal: an email field, then "Sent!").
// On main nothing opened it and its submit sent nothing (it only showed "Sent!" for 2 s). There is still no backend
// that sends a student invite, so this stays without an entry point (TeacherDashboardPage: showInviteModal).
// To ship it: a server endpoint that sends the invite (edge function with a mail provider, or an RPC writing an
// invites row that a worker mails) → pass it as `sendInvite`, then add a button (docs/design-audit/feature-ledger.md).
import { useState, type FormEvent } from "react";
import { Check, Mail } from "lucide-react";
import { Button, Field, Input, Modal } from "@/components/ui/ds";

export interface InviteStudentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sends the invite. Without it the form says plainly that invites can't be sent yet (nothing is faked). */
  sendInvite?: (email: string) => Promise<void>;
}

export default function InviteStudentModal({ open, onOpenChange, sendInvite }: InviteStudentModalProps) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) { setEmail(""); setState("idle"); setError(null); }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!sendInvite) { setError("Sending invites isn't available yet."); setState("error"); return; }
    setState("sending"); setError(null);
    try {
      await sendInvite(email.trim());
      setState("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the invite. Try again.");
      setState("error");
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={close}
      title="Invite student"
      description="Send an email invitation to your student."
      size="sm"
      footer={state === "sent"
        ? <Button onClick={() => close(false)}>Done</Button>
        : (
          <>
            <Button variant="secondary" onClick={() => close(false)}>Cancel</Button>
            <Button type="submit" form="invite-student-form" loading={state === "sending"}>
              <Mail aria-hidden="true" /> Send invitation
            </Button>
          </>
        )}
    >
      {state === "sent" ? (
        <div className="flex flex-col items-center py-4 text-center" role="status">
          <span className="mb-3 grid h-12 w-12 place-items-center rounded-ds-full bg-status-success-subtle text-status-success" aria-hidden="true">
            <Check className="h-5 w-5" />
          </span>
          <p className="text-ds-base font-semibold text-ink">Invitation sent</p>
          <p className="mt-1 text-ds-sm text-ink-secondary">They'll appear once they join.</p>
        </div>
      ) : (
        <form id="invite-student-form" onSubmit={submit} noValidate={false}>
          <Field label="Student's email" error={error ?? undefined} required>
            <Input type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </form>
      )}
    </Modal>
  );
}
