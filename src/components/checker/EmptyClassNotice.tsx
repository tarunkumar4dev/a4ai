// src/components/checker/EmptyClassNotice.tsx
// Shown when the class a teacher chose has no students: says so, and says where students come from.
// Institute teachers cannot add a student by name (a copy must belong to a real student record so results, parents
// and the class leaderboard line up), so the way on is: another class, or the people who may add students.

import React from "react";
import { AlertTriangle } from "lucide-react";

export default function EmptyClassNotice({ batchName, canManageStudents, otherClasses, noClassHasStudents, switchWhere = "below" }: {
  /** the class that has no students (null: none was chosen) */
  batchName: string | null;
  /** admin / HOD: may add students themselves, so the notice links to the Students page */
  canManageStudents: boolean;
  /** how many of the teacher's other classes do have students (0: nothing to switch to) */
  otherClasses: number;
  noClassHasStudents?: boolean;
  /** where the class choice is on the screen showing this notice */
  switchWhere?: "above" | "below";
}) {
  const lead = noClassHasStudents
    ? "None of your classes has students yet."
    : `${batchName ? `“${batchName}”` : "This class"} has no students yet.`;
  return (
    <div role="status" data-testid="empty-class-notice"
      className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-5 text-amber-900">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p>
        <strong>{lead}</strong>{" "}
        {otherClasses > 0 && !noClassHasStudents && `Choose another class ${switchWhere}. `}
        {canManageStudents
          ? <>Add them on the <a href="/students" className="font-bold underline">Students page</a>, then come back to this check.</>
          : "Students are added by your admin or HOD. Ask them to add this class's students, then come back to this check."}
      </p>
    </div>
  );
}
