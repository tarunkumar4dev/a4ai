import { Link } from "react-router-dom";
import { ArrowLeft, KeyRound } from "lucide-react";
import AnswerKeyImportPanel from "./AnswerKeyImportPanel";

export default function AnswerKeyAdminPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white p-4 md:p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              to="/admin/pyq"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to PYQ Admin
            </Link>
            <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-slate-900">
              <KeyRound className="h-6 w-6 text-indigo-700" />
              NCERT Answer-Key Import Pipeline
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Audit, preview, and safely import verified or draft answer keys into <code>ncert_question_answer_keys</code>.
            </p>
          </div>
        </div>
        <AnswerKeyImportPanel />
      </div>
    </div>
  );
}
