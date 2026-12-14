// src/components/institute/InstituteTeacherPanel.tsx
// Shows teacher's institute info — name, role, department, batches, student count
// Fixes: #1 prominent card, #2 teacher name, #3 department display, #7 join prompt
// Fix (current): removed misleading "all institute batches" fallback for unassigned
//                teachers. Now unassigned teachers see a proper empty state.

import React, { useState, useEffect } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useNavigate } from "react-router-dom";
import { useMyScope } from "@/hooks/useMyScope";
import { Building2 } from "lucide-react";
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
      <div style={{
        background: "#fff",
        border: "1.5px dashed #E2E8F0",
        borderRadius: 20,
        padding: "24px 28px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        flexWrap: "wrap",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ width: 44, height: 44, borderRadius: 12, background: "#FFF1EC", color: "#D93F4D", display: "flex", alignItems: "center", justifyContent: "center" }}><Building2 size={22} aria-hidden="true" /></div>
          <div>
            <p style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 700, color: "#1E293B" }}>Not part of any institute</p>
            <p style={{ margin: "2px 0 0", fontSize: "0.8125rem", color: "#94A3B8" }}>Join an institute to manage classes and students</p>
          </div>
        </div>
        <button
          onClick={() => navigate("/join-institute")}
          style={{ background: "#111111", color: "#fff", border: "none", borderRadius: 12, padding: "10px 22px", minHeight: 44, fontWeight: 700, fontSize: "0.875rem", cursor: "pointer", whiteSpace: "nowrap" }}
        >
          Join Institute →
        </button>
      </div>
    );
  }

  // ── Loading ───────────────────────────────────────────────────
  if (loading) {
    return (
      <div style={{ background: "#fff", borderRadius: 20, padding: 24, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
        <div style={{ height: 80, background: "#F8FAFC", borderRadius: 12, animation: "pulse 1.5s ease-in-out infinite" }} />
        <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:.5}}`}</style>
      </div>
    );
  }

  if (!institute || !member) return null;

  const roleLabel = member.role === "hod" && HOD_ENABLED ? "HOD" : member.role === "admin" ? "Administrator" : "Teacher";

  // ── Main Card ─────────────────────────────────────────────────
  return (
    <div
      className="bg-white dark:bg-slate-900 rounded-[20px] shadow-sm border border-slate-100 dark:border-white/10 overflow-hidden"
    >
      {/* Header stripe */}
      <div style={{
        background: "linear-gradient(135deg, #FF7043, #F4511E)",
        padding: "18px 24px",
        display: "flex",
        alignItems: "center",
        gap: 14,
      }}>
        {/* Logo or initials */}
        <div style={{
          width: 52, height: 52, borderRadius: 14, overflow: "hidden",
          background: "rgba(255,255,255,0.2)",
          display: "flex", alignItems: "center", justifyContent: "center",
          border: "2px solid rgba(255,255,255,0.3)", flexShrink: 0,
        }}>
          {logoUrl
            ? <img src={logoUrl} alt="logo" width={64} height={64} decoding="async" onError={() => setLogoUrl(null)} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
            : <span style={{ fontSize: "1.25rem", fontWeight: 900, color: "#fff" }}>
                {institute.name.slice(0, 2).toUpperCase()}
              </span>
          }
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 800, color: "#fff", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {institute.name}
          </p>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
            <span style={{ background: "rgba(255,255,255,0.25)", color: "#fff", fontSize: "0.6875rem", fontWeight: 700, padding: "2px 10px", borderRadius: 20 }}>
              {roleLabel}
            </span>
            {member.department_name && (
              <span style={{ background: "rgba(255,255,255,0.15)", color: "rgba(255,255,255,0.9)", fontSize: "0.6875rem", fontWeight: 600, padding: "2px 10px", borderRadius: 20 }}>
                Dept: {member.department_name}
              </span>
            )}
            {!member.department_name && (
              <span style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.6875rem" }}>No department assigned yet</span>
            )}
          </div>
        </div>

        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <p style={{ margin: 0, fontSize: "1.5rem", fontWeight: 900, color: "#fff", lineHeight: 1 }}>{totalStudents}</p>
          <p style={{ margin: 0, fontSize: "0.625rem", color: "rgba(255,255,255,0.75)", fontWeight: 700, textTransform: "uppercase" }}>Students</p>
        </div>
      </div>

      {/* Batches list */}
      <div style={{ padding: "16px 24px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <p style={{ margin: 0, fontSize: "0.75rem", fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: 1 }}>
            My Batches ({batches.length})
          </p>
          <span style={{ fontSize: "0.6875rem", color: "#94A3B8" }}>
            {batches.length} batch{batches.length !== 1 ? "es" : ""}
          </span>
        </div>

        {batches.length === 0 ? (
          <div style={{ textAlign: "center", padding: "16px 0", color: "#94A3B8", fontSize: "0.8125rem" }}>
            <p style={{ margin: 0 }}>No batches assigned yet</p>
            <p style={{ margin: "4px 0 0", fontSize: "0.75rem" }}>Your admin will assign you to batches</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div
              data-testid="teacher-batch-grid"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4"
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
                    className={`min-h-[126px] flex flex-col justify-between p-4 bg-slate-50/90 dark:bg-slate-800/60 rounded-2xl border border-slate-200/70 dark:border-white/10 transition-all ${
                      clickable
                        ? "cursor-pointer hover:bg-white dark:hover:bg-slate-800 hover:border-orange-300 dark:hover:border-orange-500/40 hover:shadow-sm"
                        : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-[#FFF5F2] dark:bg-orange-500/10 flex items-center justify-center text-[#FF7043] text-sm shrink-0">
                          📚
                        </div>
                        <div className="min-w-0">
                          <p className="m-0 text-sm font-bold text-slate-800 dark:text-white truncate" title={b.name}>
                            {b.name}
                          </p>
                          <p className="m-0 text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                            {b.class_level ? `Class ${b.class_level}` : "Batch"}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-slate-200/75 dark:bg-slate-700/70 px-2.5 py-0.5 rounded-full shrink-0">
                        {b.student_count ?? 0} student{(b.student_count ?? 0) !== 1 ? "s" : ""}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-3 mt-2 border-t border-slate-200/60 dark:border-white/5">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        {(b.subjects || []).slice(0, 2).map((s) => (
                          <span
                            key={s}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300 truncate max-w-[120px]"
                          >
                            {s}
                          </span>
                        ))}
                        {(b.subjects || []).length > 2 && (
                          <span className="text-[10px] font-bold text-slate-400">
                            +{(b.subjects || []).length - 2}
                          </span>
                        )}
                        {b.isProctor && PROCTOR_UI_ENABLED && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 dark:bg-teal-500/10 dark:text-teal-300">
                            Class teacher
                          </span>
                        )}
                      </div>
                      {clickable && (
                        <span className="text-[11px] font-bold text-[#F4511E] dark:text-orange-400 shrink-0">
                          Open →
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {batches.length > visibleBatchLimit && (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={() => setVisibleBatchLimit((v) => v + 12)}
                  className="px-4 py-1.5 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 transition-colors"
                >
                  Show more batches ({batches.length - visibleBatchLimit} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}