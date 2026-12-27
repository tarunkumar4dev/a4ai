// src/components/institute/InstituteTeacherPanel.tsx
// Shows teacher's institute info — name, role, department, batches, student count
// Fixes: #1 prominent card, #2 teacher name, #3 department display, #7 join prompt
// Fix (current): removed misleading "all institute batches" fallback for unassigned
//                teachers. Now unassigned teachers see a proper empty state.

import React, { useState, useEffect } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useNavigate } from "react-router-dom";
import { useMyScope } from "@/hooks/useMyScope";
import { ArrowRight, BookOpen, Building2 } from "lucide-react";
import { Badge, Button, Card, Skeleton } from "@/components/ui/ds";
import { HOD_ENABLED, PROCTOR_UI_ENABLED } from "@/config/features";

type InstituteInfo = {
  id: string;
  name: string;
  logo_url?: string | null;
};

type MemberInfo = {
  role: string;
  status: string;
  department_name?: string;
  department_id?: string | null;
};

type BatchInfo = {
  id: string;
  name: string;
  class_level?: string;
  student_count?: number;
  /** Subjects I teach in this batch (teaching_assignments) — a batch is a class, a class has subjects. */
  subjects?: string[];
  /** I'm the class teacher (proctor) of this batch's section — I see it for every subject, not just mine. */
  isProctor?: boolean;
};

export default function InstituteTeacherPanel({
  userId,
  userEmail,
  onSelectBatch,
}: {
  userId?: string;
  userEmail?: string;
  onSelectBatch?: (batchId: string) => void;
}) {
  const navigate = useNavigate();
  const [loading, setLoading]       = useState(true);
  const [institute, setInstitute]   = useState<InstituteInfo | null>(null);
  const [member, setMember]         = useState<MemberInfo | null>(null);
  const [batches, setBatches]       = useState<BatchInfo[]>([]);
  const [totalStudents, setTotalStudents] = useState(0);
  const [logoUrl, setLogoUrl]       = useState<string | null>(null);
  const [visibleBatchLimit, setVisibleBatchLimit] = useState(12);

  // Institute + "My Batches" come from useMyScope (teaching + proctor sections). Never teacher_batches.
  const scope = useMyScope();

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!scope.loading && (userId || userEmail)) load(); }, [userId, userEmail, scope]);

  async function load() {
    setLoading(true);
    try {
      const instId = scope.instituteId;
      if (!instId) { setLoading(false); return; }

      // 1 + 3 in parallel (independent): own membership rows — only for the role / department
      // label, multi-row safe (HOD + teacher etc.) — and the institute name.
      const [{ data: memData }, { data: inst }] = await Promise.all([
        supabase
          .from("institute_members")
          .select("role, status, department_id")
          .eq("user_id", userId)
          .eq("institute_id", instId)
          .eq("status", "active"),
        supabase.from("institutes").select("id, name").eq("id", instId).maybeSingle(),
      ]);
      const myRow = (memData || []).find(m => m.role === "hod") || (memData || [])[0];
      const memberRole = scope.isAdmin ? "admin" : myRow?.role || "teacher";
      const memberStatus = myRow?.status || "active";
      const departmentId: string | null = myRow?.department_id || null;

      if (!inst) { setLoading(false); return; }
      setInstitute(inst);

      // 4. Get department name if assigned
      let deptName = "";
      if (departmentId) {
        const { data: dept } = await supabase
          .from("departments")
          .select("name")
          .eq("id", departmentId)
          .single();
        if (dept) deptName = dept.name;
      }

      setMember({
        role: memberRole,
        status: memberStatus,
        department_name: deptName || undefined,
        department_id: departmentId,
      });

      // 5. My batches = useMyScope (teaching_assignments / timetable + proctor sections).
      //    No teacher_batches, no department fallback, no whole-institute fallback → true empty state if unassigned.
      const batchRows: BatchInfo[] = scope.batches.map(b => ({
        id: b.id,
        name: b.name,
        class_level: b.class_level || undefined,
        isProctor: !!b.section_id && scope.proctorSectionIds.includes(b.section_id),
      }));
      setBatches(batchRows);
      setTotalStudents(0);

      if (batchRows && batchRows.length > 0) {
        const batchIds = batchRows.map(b => b.id);
        // Student counts + the subject I teach in each batch.
        // Prefer grouped server RPC (1 row per batch) instead of downloading all student_batches rows.
        const [countsRpcRes, { data: taRows }] = await Promise.all([
          supabase.rpc("get_batch_student_counts", { p_batch_ids: batchIds }),
          userId
            ? supabase
                .from("teaching_assignments")
                .select("batch_id, subjects(name, code)")
                .eq("teacher_id", userId)
                .eq("is_active", true)
                .in("batch_id", batchIds)
            : Promise.resolve({ data: [] as any[] }),
        ]);

        const countMap: Record<string, number> = {};
        let distinctTotal = 0;

        if (!countsRpcRes.error && Array.isArray(countsRpcRes.data)) {
          countsRpcRes.data.forEach((row: any) => {
            if (row?.batch_id) countMap[row.batch_id] = Number(row.student_count || 0);
            if (row?.distinct_students != null) distinctTotal = Number(row.distinct_students || 0);
          });
        } else {
          // Graceful fallback until migration 40 runs
          const { data: stuCounts } = await supabase
            .from("student_batches")
            .select("student_id, batch_id, students!inner(is_active)")
            .eq("students.is_active", true)
            .in("batch_id", batchIds);
          stuCounts?.forEach(s => {
            if (s.batch_id) countMap[s.batch_id] = (countMap[s.batch_id] || 0) + 1;
          });
          distinctTotal = new Set((stuCounts || []).map((s: any) => s.student_id)).size;
        }

        const subjMap: Record<string, string[]> = {};
        (taRows || []).forEach((r: any) => {
          // PostgREST returns the embed as an object (or a 1-element array depending on the relation)
          const subj = Array.isArray(r.subjects) ? r.subjects[0] : r.subjects;
          const label: string | undefined = subj?.name || subj?.code;
          if (!label) return;
          if (!subjMap[r.batch_id]) subjMap[r.batch_id] = [];
          if (!subjMap[r.batch_id].includes(label)) subjMap[r.batch_id].push(label);
        });

        const enriched = batchRows.map(b => ({
          ...b,
          student_count: countMap[b.id] || 0,
          subjects: subjMap[b.id] || [],
        }));
        setBatches(enriched);
        setTotalStudents(distinctTotal);
      }

      // 6. Logo: the <img> just tries the public URL and hides itself if there is none —
      //    no extra HEAD round trip, and no ?t= cache-buster so the browser/CDN can cache it.
      setLogoUrl(supabase.storage.from("institute-assets").getPublicUrl(`${inst.id}/logo`).data.publicUrl);

    } catch (e) { console.error("InstituteTeacherPanel:", e); }
    setLoading(false);
  }

  // ── Not in any institute ──────────────────────────────────────
  if (!loading && !institute) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-ds-md border border-line bg-canvas text-ink" aria-hidden="true">
            <Building2 className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-ds-base font-semibold text-ink">Not part of any institute</p>
            <p className="text-ds-sm text-ink-secondary">Join an institute to manage classes and students</p>
          </div>
        </div>
        <Button onClick={() => navigate("/join-institute")}>Join institute</Button>
      </Card>
    );
  }

  // ── Loading ───────────────────────────────────────────────────
  if (loading) {
    return (
      <Card role="status">
        <span className="sr-only">Loading your classes…</span>
        <Skeleton className="h-20" />
      </Card>
    );
  }

  if (!institute || !member) return null;

  const roleLabel = member.role === "hod" && HOD_ENABLED ? "HOD" : member.role === "admin" ? "Administrator" : "Teacher";

  // ── Main Card ─────────────────────────────────────────────────
  return (
    <Card as="section" padding="none" aria-labelledby="teacher-institute-name" className="overflow-hidden">
      {/* Institute: logo or initials, name, role · department, students */}
      <div className="flex items-center gap-3 border-b border-line-subtle px-4 py-4 sm:px-6">
        <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-ds-md border border-line bg-canvas">
          {logoUrl
            ? <img src={logoUrl} alt="" width={64} height={64} decoding="async" onError={() => setLogoUrl(null)} className="h-full w-full object-contain" />
            : <span className="text-ds-base font-bold text-ink" aria-hidden="true">{institute.name.slice(0, 2).toUpperCase()}</span>}
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="teacher-institute-name" className="truncate text-ds-lg font-semibold tracking-ds-tight text-ink">{institute.name}</h2>
          <p className="truncate text-ds-sm text-ink-secondary">
            {roleLabel}
            {member.department_name ? ` · ${member.department_name}` : " · No department assigned yet"}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-ds-2xl font-bold tracking-ds-tight text-ink tabular-nums">{totalStudents}</p>
          <p className="text-ds-xs text-ink-muted">Students</p>
        </div>
      </div>

      {/* Batches */}
      <div className="px-4 py-4 sm:px-6">
        <p className="mb-3 text-ds-sm font-semibold text-ink">
          My batches <span className="font-normal text-ink-muted">({batches.length})</span>
        </p>

        {batches.length === 0 ? (
          <div className="py-4 text-center">
            <p className="text-ds-sm text-ink-secondary">No batches assigned yet</p>
            <p className="mt-1 text-ds-xs text-ink-muted">Your admin will assign you to batches</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div
              data-testid="teacher-batch-grid"
              className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {batches.slice(0, visibleBatchLimit).map((b) => {
                const clickable = typeof onSelectBatch === "function";
                return (
                  <div
                    key={b.id}
                    data-testid="teacher-batch-card"
                    role={clickable ? "button" : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    onClick={clickable ? () => onSelectBatch(b.id) : undefined}
                    onKeyDown={
                      clickable
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectBatch(b.id);
                            }
                          }
                        : undefined
                    }
                    className={`group flex min-h-[7rem] flex-col justify-between rounded-ds-md border border-line bg-surface p-4 ${
                      clickable
                        ? "cursor-pointer hover:border-line-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                        : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-ds-sm border border-line bg-canvas text-ink-secondary" aria-hidden="true">
                          <BookOpen className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-ds-base font-semibold text-ink" title={b.name}>
                            {b.name}
                          </p>
                          <p className="text-ds-xs text-ink-muted">
                            {b.class_level ? `Class ${b.class_level}` : "Batch"}
                            {" · "}
                            {b.student_count ?? 0} student{(b.student_count ?? 0) !== 1 ? "s" : ""}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-line-subtle pt-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {(b.subjects || []).slice(0, 2).map((s) => (
                          <Badge key={s} className="max-w-[120px] truncate">
                            {s}
                          </Badge>
                        ))}
                        {(b.subjects || []).length > 2 && (
                          <span className="text-ds-xs font-semibold text-ink-muted">
                            +{(b.subjects || []).length - 2}
                          </span>
                        )}
                        {b.isProctor && PROCTOR_UI_ENABLED && (
                          <Badge tone="info">Class teacher</Badge>
                        )}
                      </div>
                      {clickable && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-ds-xs font-semibold text-ink-secondary group-hover:text-ink">
                          Open <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {batches.length > visibleBatchLimit && (
              <div className="flex justify-center pt-1">
                <Button variant="secondary" size="sm" onClick={() => setVisibleBatchLimit((v) => v + 12)}>
                  Show more batches ({batches.length - visibleBatchLimit} remaining)
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}