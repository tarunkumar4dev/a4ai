// src/pages/AuthCallback.tsx
// Google and email links land here. Gets the session, then FinishLogin opens the right dashboard.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseClient";
import { useToast } from "@/hooks/use-toast";
import FinishLogin from "@/components/auth/FinishLogin";

/** Name + email from the provider. In the background: the row already exists (handle_new_user) and nothing waits for it. */
async function refreshProfile(user: User): Promise<void> {
  const full_name = (user.user_metadata?.full_name as string) || (user.user_metadata?.name as string) || "New User";
  try {
    await supabase.from("profiles").upsert({ id: user.id, email: user.email, full_name }, { onConflict: "id", ignoreDuplicates: true });
    await supabase.from("profiles").update({ email: user.email, full_name, updated_at: new Date().toISOString() }).eq("id", user.id);
  } catch (e) {
    console.debug("Profile refresh skipped:", e);
  }
}

export default function AuthCallback() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const hasRun = useRef(false);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    if (hasRun.current) return;
    hasRun.current = true;

    const handleCallback = async () => {
      try {
        const url = new URL(window.location.href);
        const oauthError = url.searchParams.get("error");
        if (oauthError) {
          throw new Error(oauthError === "access_denied"
            ? "Sign-in was cancelled or the link has expired."
            : url.searchParams.get("error_description") || oauthError);
        }

        // getSession waits for the client, which exchanges ?code= itself (detectSessionInUrl); ours is the fallback
        let { data: { session } } = await supabase.auth.getSession();
        const code = url.searchParams.get("code");
        if (!session && code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          session = data?.session ?? (await supabase.auth.getSession()).data.session;
          if (!session && error) throw error;
        }
        if (!session) throw new Error("This sign-in link is not valid any more. Please sign in again.");

        void refreshProfile(session.user);
        window.history.replaceState(window.history.state, "", "/auth/callback");
        setSignedIn(true);
      } catch (error) {
        console.error("OAuth callback error:", error);
        toast({ title: "Sign-in failed", description: (error as Error)?.message || "Please try again.", variant: "destructive" });
        navigate("/login", { replace: true });
      }
    };
    void handleCallback();
  }, [navigate, toast]);

  if (signedIn) return <FinishLogin />;
  return (
    <div role="status" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-white">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-black/20 border-t-black" />
      <p className="text-sm font-medium text-slate-600">Signing you in…</p>
    </div>
  );
}
