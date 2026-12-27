// The one place every sign-in ends (login, signup, Google / email link callback): waits for the access check that
// AccessProvider already makes, then opens the right dashboard. Chose "Teacher" but not on the list → signed out again,
// with the reason on the login page.
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/providers/AuthProvider";
import { useAccess } from "@/context/AccessProvider";
import { supabase } from "@/lib/supabaseClient";
import { isListedStaff, resolveHomeRoute } from "@/lib/homeRoute";
import { takeRedirectAfterLogin } from "@/lib/authHelpers";
import { takeLoginAs, teacherRefusal } from "@/lib/teacherLogin";

export default function FinishLogin() {
  const navigate = useNavigate();
  const { user, role } = useAuth();
  const { access, loading, error, refresh } = useAccess();
  const done = useRef(false);

  useEffect(() => {
    if (loading || !user || !access || done.current) return;
    done.current = true;
    const as = takeLoginAs();
    const listed = isListedStaff(access);

    const finish = async () => {
      if (as === "teacher" && listed === false) {
        const refused = teacherRefusal(access.staff_access, user.email || (user.phone ? `+${user.phone}` : null));
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        navigate("/login?as=teacher", { replace: true, state: { refused } });
        return;
      }
      let signupRole = role;
      if (!user.user_metadata?.role && (listed === false || (listed === undefined && as === "student"))) {
        await supabase.auth.updateUser({ data: { role: "student" } }).catch(() => undefined); // first Google sign-in of a student
        signupRole = "student";
      }
      navigate(takeRedirectAfterLogin() ?? resolveHomeRoute(access, signupRole), { replace: true });
    };
    void finish();
  }, [loading, user, access, role, navigate]);

  if (!loading && user && !access && error) {
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-1 bg-white p-6 text-center">
        <p className="font-bold text-[#1B1B1B]">We couldn&apos;t check your access.</p>
        <p className="text-sm text-[#5D6570]">Check your internet connection and try again.</p>
        <button onClick={refresh} className="mt-4 min-h-[44px] rounded-xl bg-[#111111] px-5 font-bold text-white hover:bg-[#222222]">Retry</button>
      </div>
    );
  }
  return (
    <div role="status" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-white">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-black/20 border-t-black" />
      <p className="text-sm font-medium text-slate-600">Signing you in…</p>
    </div>
  );
}
