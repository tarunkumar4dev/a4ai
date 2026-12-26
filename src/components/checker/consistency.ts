import type { CheckSheet } from "./copyCheckerApi";

type Alert = { question: string; issue: string; ids: string[] };

/** Teacher-only signals for this session. No cross-copy evidence is returned to individual reports. */
export function consistencyAlerts(sheets: CheckSheet[]): Alert[] {
  const groups = new Map<string, {
    question: string; attempts: string[]; lost: string[]; disputed: string[];
    byEvidence: Map<string, { ids: string[]; marks: Set<number> }>;
  }>();
  for (const sheet of sheets) {
    const result = sheet.ai_result;
    if (!result || !["approved", "checked"].includes(sheet.status)) continue;
    const version = result.assessment_version;
    const hash = result.key?.hash ?? version?.scheme;
    if (!hash) continue; // never compare unversioned older copies
    for (const q of result.graded_questions) {
      if (q.counted === false || q.not_attempted || q.teacher_marks != null || q.leniency) continue;
      const key = JSON.stringify([sheet.session_id, hash, result.key?.version ?? version?.version,
        version?.rules, q.q_no, q.max_marks]);
      if (!groups.has(key)) groups.set(key, { question: q.q_no, attempts: [], lost: [], disputed: [], byEvidence: new Map() });
      const group = groups.get(key)!;
      group.attempts.push(sheet.id);
      if (q.marks_awarded < q.max_marks) group.lost.push(sheet.id);
      if (q.review_reasons?.some(r => /reference requires|answer key|key letter/i.test(r))) group.disputed.push(sheet.id);
      if (q.legibility_issue) continue;
      const normalized = (text: string) => text?.normalize("NFKC").trim().replace(/\s+/g, " ");
      const parts = q.subpart_grades?.filter(part => part.counted !== false) ?? [];
      const text = q.has_subparts
        ? parts.length && parts.every(part => !part.legibility_issue && !part.not_attempted && part.student_answer_summary)
          ? JSON.stringify(parts.map(part => [part.sub_id, normalized(part.student_answer_summary)])) : ""
        : normalized(q.student_answer_summary);
      const concepts = [...(q.key_concepts_found ?? [])].sort();
      const missed = [...(q.key_concepts_missed ?? [])].sort();
      const signatures = text ? ["text " + text] : [];
      if (concepts.length >= 2 && !missed.length) signatures.push("concepts " + JSON.stringify(concepts));
      for (const signature of signatures) {
        if (!group.byEvidence.has(signature)) group.byEvidence.set(signature, { ids: [], marks: new Set() });
        const same = group.byEvidence.get(signature)!;
        same.ids.push(sheet.id);
        same.marks.add(q.marks_awarded);
      }
    }
  }
  const alerts: Alert[] = [];
  for (const { question, byEvidence, attempts, lost, disputed } of groups.values()) {
    const inconsistent = new Set<string>();
    for (const { ids, marks } of byEvidence.values()) if (marks.size > 1) ids.forEach(id => inconsistent.add(id));
    if (inconsistent.size) alerts.push({ question, issue: "Similar answers received different marks", ids: [...inconsistent] });
    if (disputed.length >= 2) alerts.push({ question, issue: "Check the answer key", ids: disputed });
    if (attempts.length >= 5 && lost.length / attempts.length >= 0.8)
      alerts.push({ question, issue: "Most attempts lost marks", ids: lost });
  }
  return alerts;
}
