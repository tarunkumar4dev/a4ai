// src/components/SavedTestEditor.tsx
// Opens one saved test in the paper editor (the page's ?test=<uuid> link on the generator tab, used by the voice
// assistant and any "open this test" link). Loads the saved rows, shows the same paper view the generator shows after
// it finishes, with the same branding props. "New test" (the view's reset) calls onNewTest, which clears ?test.
import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import GeneratedTestView from "@/components/GeneratedTestView";
import { api, ApiError, type GenerateTestResponse } from "@/lib/api";
import { savedTestToResult } from "@/lib/savedTestToResult";
import { loadBrandingPrefs } from "@/lib/paperBranding";
import { useAuth } from "@/providers/AuthProvider";

interface Props {
  testId: string;
  onNewTest: () => void;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function loadErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 404) return "This test was not found in your saved tests.";
    if (e.status === 401 || e.status === 403) return "Please sign in again to open this test.";
    if (e.status === 400) return "This test link is not valid.";
  }
  return "Could not open this test. Check your connection and try again.";
}

export default function SavedTestEditor({ testId, onNewTest }: Props) {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const [result, setResult] = useState<GenerateTestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Same source the generator form reads its branding from.
  const branding = useMemo(() => loadBrandingPrefs(), []);

  useEffect(() => {
    if (authLoading) return;
    setResult(null);
    setError(null);
    if (!UUID_RE.test(testId)) { setError("This test link is not valid."); return; }
    if (!userId) { setError("Please sign in to open this test."); return; }
    let active = true;
    api.getTest(testId, userId)
      .then((saved) => { if (active) setResult(savedTestToResult(saved)); })
      .catch((e) => { if (active) setError(loadErrorMessage(e)); });
    return () => { active = false; };
  }, [testId, userId, authLoading, attempt]);

  if (error) {
    return (
      <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-gray-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-gray-800">{error}</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => setAttempt((n) => n + 1)}
            className="min-h-[44px] rounded-xl border border-gray-300 px-4 text-sm font-bold text-gray-700 hover:bg-gray-50">
            Try again
          </button>
          <button type="button" onClick={onNewTest}
            className="min-h-[44px] rounded-xl bg-[#111111] px-4 text-sm font-bold text-white hover:bg-black">
            New test
          </button>
        </div>
      </div>
    );
  }

  if (!result) {
    return (
      <div role="status" className="flex flex-col items-center justify-center gap-3 py-20 text-gray-500">
        <Loader2 className="h-7 w-7 animate-spin text-gray-700" />
        <span className="text-xs font-semibold">Opening your test...</span>
      </div>
    );
  }

  const documentType = result.meta?.documentType === "assignment" ? "assignment" : "test";
  return (
    <div className="space-y-4 pb-28 sm:space-y-6 sm:pb-32">
      <GeneratedTestView
        key={result.testId}
        result={result}
        onReset={onNewTest}
        logoBase64={branding.logoBase64}
        documentType={documentType}
        initialInstituteName={branding.instituteName}
        initialTeacherName={branding.teacherName}
        watermarkEnabled={branding.watermarkEnabled}
        watermarkText={branding.watermarkText}
        watermarkLogo={branding.watermarkLogo}
      />
    </div>
  );
}
