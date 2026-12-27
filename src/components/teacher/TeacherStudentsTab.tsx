// src/components/teacher/TeacherStudentsTab.tsx
// Comprehensive, responsive student directory & roster for Teachers
// Features: Search, Batch filtering, Attendance tracking, Profile navigation,
// WhatsApp/Call parent integration, Excel/CSV export, and Add Student modal.

import React, { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/lib/supabaseClient";
import { toast } from "sonner";
import { useMyScope } from "@/hooks/useMyScope";
import { openWhatsApp as openWa } from "@/lib/whatsapp";
import { indianMobile10, maskParentPhone, toStoredParentPhone } from "@/lib/parentNotify";
import { HOD_ENABLED } from "@/config/features";
import { displayBatchId, inBatch, mergeRosterRows } from "@/lib/teacherRoster";
import TeacherStudentEditModal from "./TeacherStudentEditModal";
import type { TeacherEditPatch } from "@/lib/teacherStudentEdit";
import {
  Users,
  Search,
  GraduationCap,
  Phone,
  Mail,
  Download,
  Filter,
  ArrowUpDown,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Plus,
  Eye,
  MessageCircle,
  ExternalLink,
  Copy,
  Check,
  UserCheck,
  Layers,
  Sparkles,
  CalendarCheck,
  X,
  PhoneCall,
  LayoutGrid,
  List,
  UserMinus,
} from "lucide-react";

/** Message for a failed teacher_add_student / teacher_remove_student call. */
function rosterError(err: { code?: string; message?: string }): string {
  if (err.code === "PGRST202") {
    return "Adding / removing students needs a one-time database update (migration 51). Ask your admin to run it.";
  }
  return err.message || "Something went wrong. Please try again.";
}

/* ─── Interfaces ────────────────────────────────────────────────────────── */
export interface BatchInfo {
  id: string;
  name: string;
  class_level?: string;
  department_id?: string | null;
  subject?: string;
}

export interface StudentRecord {
  id: string;
  name: string;
  roll_no?: string | null;
  class_level?: string | null;
  batch_id?: string | null;
  /** every batch this student is in (student_batches + main + lab) — migration 33 */
  batch_ids?: string[];
  batch_name?: string;
  section_id?: string | null;
  parent_name?: string | null;
  parent_phone?: string | null;
  phone?: string | null;
  email?: string | null;
  gender?: string | null;
  is_active?: boolean;
  created_at?: string;
  access_code?: string | null;
  total_sessions?: number;
  present_sessions?: number;
  attendance_pct?: number | null;
}

interface TeacherStudentsTabProps {
  userId?: string;
  userEmail?: string;
  onNavigateTab?: (tab: string) => void;
  initialBatchId?: string | null;
}

/* ─── Component ──────────────────────────────────────────────────────────── */
export default function TeacherStudentsTab({
  userId,
  userEmail,
  onNavigateTab,
  initialBatchId,
}: TeacherStudentsTabProps) {
  const navigate = useNavigate();

  // State
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [instituteId, setInstituteId] = useState<string | null>(null);
  const [instituteName, setInstituteName] = useState<string>("Institute");
  const [userRole, setUserRole] = useState<string>("teacher");
  const [batches, setBatches] = useState<BatchInfo[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);

  // Filters & Controls
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedBatchId, setSelectedBatchId] = useState<string>(initialBatchId || "all");
  useEffect(() => {
    if (initialBatchId) setSelectedBatchId(initialBatchId);
  }, [initialBatchId]);
  const [attendanceFilter, setAttendanceFilter] = useState<"all" | "good" | "warning">("all");
  const [sortBy, setSortBy] = useState<"name-asc" | "name-desc" | "roll-asc" | "roll-desc" | "att-desc" | "att-asc">("name-asc");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Quick Detail Modal State
  const [selectedStudent, setSelectedStudent] = useState<StudentRecord | null>(null);

  // Guardian contact edit, inside the detail modal. Only offered to those RLS (stu_update) lets
  // through — institute admin, the department's HOD, or the section's class teacher.
  const [editGuardian, setEditGuardian] = useState(false);
  const [guardianForm, setGuardianForm] = useState({ parent_name: "", parent_phone: "" });
  const [savingGuardian, setSavingGuardian] = useState(false);
  // A different student — or a closed modal — must not inherit the last row's open edit form.
  useEffect(() => { setEditGuardian(false); }, [selectedStudent?.id]);

  // Add Student Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({
    name: "",
    roll_no: "",
    batch_id: "",
    class_level: "",
    parent_name: "",
    parent_phone: "",
    phone: "",
    email: "",
    gender: "male",
  });
  const [submittingAdd, setSubmittingAdd] = useState(false);

  const scope = useMyScope();
  /** Batches whose student list I may change (migration 51, a4_can_manage_batch_roster): admin / HOD → the batches
   *  they manage; a teacher → the batches they teach + the batches of sections they are class teacher of. */
  const rosterBatches = useMemo(() => {
    const byId = new Map<string, (typeof scope.batches)[number]>();
    [...scope.manageableBatches, ...scope.batches].forEach((b) => byId.set(b.id, b));
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [scope.manageableBatches, scope.batches]);
  const canAddStudents = rosterBatches.length > 0;
  const [removingBatchId, setRemovingBatchId] = useState<string | null>(null);
  /** Not assigned anywhere yet (no teaching batch, not a proctor) → dedicated empty state. */
  const noScope = !scope.loading && !scope.isAdmin && batches.length === 0 && scope.proctorSectionIds.length === 0;

  /** Every detail of a student can be edited by who may change the list of one of their batches, or by their class
   *  teacher (teacher_edit_student, migration 56: the same rule on the server). */
  const [editStudent, setEditStudent] = useState<StudentRecord | null>(null);
  const canEditStudent = (s: StudentRecord) =>
    rosterBatches.some((b) => inBatch(s, b.id)) || !!(s.section_id && scope.proctorSectionIds.includes(s.section_id));
  /** The saved values show at once; the list is read again from the server right after. */
  function onStudentEdited(id: string, patch: TeacherEditPatch) {
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    setSelectedStudent((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
    loadData(true);
  }

  /** Mirrors RLS stu_update: admin, the department's HOD, or this student's class teacher. */
  const canEditGuardian = (s: StudentRecord) =>
    scope.canManageStudents || !!(s.section_id && scope.proctorSectionIds.includes(s.section_id));

  /* ─── Data Fetching ────────────────────────────────────────────────────── */
  useEffect(() => {
    if (!scope.loading) loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  async function loadData(isRefresh = false) {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      // 1. Institute + role come from get_my_access() (useMyScope) — no institute_members lookups here.
      const instId = scope.instituteId;
      if (!instId) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      setInstituteId(instId);
      setUserRole(scope.isAdmin ? "admin" : scope.isHod ? "hod" : "teacher");

      const { data: inst } = await supabase
        .from("institutes")
        .select("name")
        .eq("id", instId)
        .maybeSingle();
      if (inst?.name) setInstituteName(inst.name);

      // 2. Batches = my scope only (teaching + proctor sections; admin: all).
      //    No teacher_batches / department / whole-institute fallback.
      const batchRows: BatchInfo[] = scope.batches.map((b) => ({
        id: b.id,
        name: b.name,
        class_level: b.class_level || undefined,
        department_id: b.department_id,
      }));
      const allBatchesMap: Record<string, BatchInfo> = {};
      batchRows.forEach((b) => {
        allBatchesMap[b.id] = b;
      });
      setBatches(batchRows);

      // Pre-select a batch in the add form — one this user may add students to (see rosterBatches)
      const firstAddable = scope.manageableBatches[0] ?? scope.batches[0];
      if (firstAddable && !addForm.batch_id) {
        setAddForm((prev) => ({
          ...prev,
          batch_id: firstAddable.id,
          class_level: firstAddable.class_level || "",
        }));
      }

      if (!scope.isAdmin && batchRows.length === 0 && scope.proctorSectionIds.length === 0) {
        setStudents([]);
        return;
      }

      // 3. Students of my batches = every MEMBER (student_batches, migration 33 — also mirrors batch_id / lab_batch_id),
      //    so a student in "Maths" + "Science" shows for both teachers; + students of my proctor sections.
      //    RLS (stu_select + stu_select_batch_member) decides which rows come back.
      const myBatchIds = batchRows.map((b) => b.id);
      const queries = scope.isAdmin
        ? [supabase.from("students").select("*, student_batches(batch_id)").eq("institute_id", instId).eq("is_active", true)]
        : [
            ...(myBatchIds.length
              ? [supabase.from("students").select("*, student_batches!inner(batch_id)")
                  .eq("institute_id", instId).eq("is_active", true).in("student_batches.batch_id", myBatchIds)]
              : []),
            ...(scope.proctorSectionIds.length
              ? [supabase.from("students").select("*").eq("institute_id", instId).eq("is_active", true)
                  .in("section_id", scope.proctorSectionIds)]
              : []),
          ];
      const results = await Promise.all(queries.map((q) => q.order("name", { ascending: true })));
      const stuError = results.find((r) => r.error)?.error ?? null;
      const rawStudents = stuError ? null : mergeRosterRows(...results.map((r) => r.data as any[]))
        .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));

      if (stuError) {
        console.error("Error loading students:", stuError);
        toast.error("Failed to load students roster");
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const stuList = rawStudents || [];
      const studentIds = stuList.map((s) => s.id);

      // 4. Safely fetch access codes if available
      const accessCodeMap: Record<string, string> = {};
      try {
        if (studentIds.length > 0) {
          const { data: codeRows } = await supabase
            .from("student_access_codes")
            .select("student_id, access_code")
            .in("student_id", studentIds);

          if (codeRows) {
            codeRows.forEach((c: any) => {
              if (c.student_id && c.access_code) {
                accessCodeMap[c.student_id] = c.access_code;
              }
            });
          }
        }
      } catch (err) {
        // Soft fail
      }

      // 5. Attendance % from attendance_records (v2) — same rule as StudentProfilePage / proctor view:
      //    % = present / all marked classes (leave counts in the total, not as present).
      //    The legacy `attendance` JSONB table is empty under v2 (always showed 0%).
      const attendanceMap: Record<
        string,
        { total: number; present: number; pct: number | null }
      > = {};

      try {
        const ids = stuList.map((s) => s.id).filter(Boolean);
        const ID_CHUNK = 150;   // keeps the .in() URL short
        const PAGE = 1000;      // PostgREST max rows per request
        for (let i = 0; i < ids.length; i += ID_CHUNK) {
          const chunk = ids.slice(i, i + ID_CHUNK);
          for (let from = 0; ; from += PAGE) {
            const { data: rows, error: attErr } = await supabase
              .from("attendance_records")
              .select("student_id, status")
              .in("student_id", chunk)
              .order("id")
              .range(from, from + PAGE - 1);
            if (attErr) { console.error("attendance_records:", attErr); break; }
            (rows || []).forEach((r: any) => {
              const a = (attendanceMap[r.student_id] ||= { total: 0, present: 0, pct: null });
              a.total += 1;
              if (r.status === "present") a.present += 1;
            });
            if (!rows || rows.length < PAGE) break;
          }
        }
        Object.values(attendanceMap).forEach((a) => {
          if (a.total > 0) a.pct = Math.round((a.present / a.total) * 100);
        });
      } catch (err) {
        // Soft fail — the list still renders without attendance
        console.error("attendance % failed:", err);
      }

      // 6. Enrich students
      const myBatchSet = new Set(Object.keys(allBatchesMap));
      const enriched: StudentRecord[] = stuList.map((s: any) => {
        const shownBatch = displayBatchId(s, myBatchSet);
        const b = shownBatch ? allBatchesMap[shownBatch] : undefined;
        const att = attendanceMap[s.id];
        return {
          ...s,
          batch_name: b?.name || "Unassigned",
          class_level: s.class_level || b?.class_level || "—",
          access_code: accessCodeMap[s.id] || null,
          total_sessions: att?.total || 0,
          present_sessions: att?.present || 0,
          attendance_pct: att && att.pct !== null ? att.pct : null,
        };
      });

      setStudents(enriched);
    } catch (e) {
      console.error("TeacherStudentsTab load error:", e);
      toast.error("Error loading student directory");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  /* ─── Add Student Handler ───────────────────────────────────────────────── */
  async function handleAddStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!addForm.name.trim()) {
      toast.error("Please enter the student's name");
      return;
    }
    if (!instituteId) {
      toast.error("Institute ID missing");
      return;
    }
    // Only into a batch whose list I may change (rosterBatches). Admin / HOD into a batch they manage keep the direct
    // insert (RLS stu_insert); everyone else goes through teacher_add_student (migration 51), which checks the same
    // rule on the server and creates a crypto-random access code.
    const targetBatch = rosterBatches.find((b) => b.id === addForm.batch_id);
    if (!targetBatch) {
      toast.error("Pick one of your batches.");
      return;
    }
    const directInsert = scope.canManageStudents && scope.manageableBatches.some((b) => b.id === targetBatch.id);
    const resetForm = () =>
      setAddForm({
        name: "",
        roll_no: "",
        batch_id: rosterBatches[0]?.id || "",
        class_level: rosterBatches[0]?.class_level || "",
        parent_name: "",
        parent_phone: "",
        phone: "",
        email: "",
        gender: "male",
      });

    setSubmittingAdd(true);
    try {
      if (!directInsert) {
        const { data, error } = await supabase.rpc("teacher_add_student", {
          p_batch_id: targetBatch.id,
          p_name: addForm.name.trim(),
          p_roll_no: addForm.roll_no.trim() || null,
          p_class_level: addForm.class_level.trim() || null,
          p_parent_name: addForm.parent_name.trim() || null,
          p_parent_phone: addForm.parent_phone.trim() || null,
          p_phone: addForm.phone.trim() || null,
          p_email: addForm.email.trim() || null,
          p_gender: addForm.gender || null,
        });
        if (error) {
          toast.error(rosterError(error));
          return;
        }
        const code = (data as { access_code?: string } | null)?.access_code;
        toast.success(`${addForm.name.trim()} enrolled in ${targetBatch.name}${code ? ` — access code ${code}` : ""}`);
        setShowAddModal(false);
        resetForm();
        loadData(true);
        return;
      }

      const payload: any = {
        institute_id: instituteId,
        department_id: targetBatch.department_id,
        section_id: targetBatch.section_id,
        name: addForm.name.trim(),
        roll_no: addForm.roll_no.trim() || null,
        batch_id: addForm.batch_id || null,
        class_level: addForm.class_level.trim() || null,
        parent_name: addForm.parent_name.trim() || null,
        parent_phone: addForm.parent_phone.trim() || null,
        phone: addForm.phone.trim() || null,
        email: addForm.email.trim() || null,
        gender: addForm.gender || "male",
        is_active: true,
      };

      const { data: newStudent, error: insertError } = await supabase
        .from("students")
        .insert(payload)
        .select()
        .single();

      if (insertError) {
        console.error("Insert error:", insertError);
        toast.error(insertError.message || "Failed to add student");
        setSubmittingAdd(false);
        return;
      }

      // Generate access code — the student is saved either way, so a failure here is a warning, not an error
      if (newStudent?.id) {
        const generatedCode = Math.floor(100000 + Math.random() * 900000).toString();
        const { error: codeErr } = await supabase.from("student_access_codes").insert({
          student_id: newStudent.id,
          institute_id: instituteId,
          batch_id: addForm.batch_id || null,
          access_code: generatedCode,
        });
        if (codeErr) {
          console.error("Access code insert error:", codeErr);
          toast.warning(`Student added, but the access code could not be created: ${codeErr.message}`);
        }
      }

      toast.success(`${addForm.name} enrolled successfully!`);
      setShowAddModal(false);
      resetForm();

      // Reload roster
      loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to add student");
    } finally {
      setSubmittingAdd(false);
    }
  }

  /* ─── Remove Student Handler (teacher_remove_student, migration 51) ───────────── */
  /** Takes the student out of ONE of my batches. Left in no batch, they are deactivated: hidden from every list and
   *  roster, attendance and marks history kept. Only the institute admin can delete a student for good. */
  async function handleRemoveStudent(student: StudentRecord, batch: { id: string; name: string }) {
    if (!window.confirm(`Remove ${student.name} from ${batch.name}?`)) return;
    if (!window.confirm(
      `Are you sure? ${student.name} will no longer be in ${batch.name}. If they are not in any other batch, ` +
      `they will be hidden from all lists (their attendance and marks are kept).`)) return;

    setRemovingBatchId(batch.id);
    try {
      const { data, error } = await supabase.rpc("teacher_remove_student", {
        p_student_id: student.id,
        p_batch_id: batch.id,
      });
      if (error) {
        toast.error(rosterError(error));
        return;
      }
      const deactivated = (data as { deactivated?: boolean } | null)?.deactivated;
      toast.success(deactivated
        ? `${student.name} removed from ${batch.name} (in no other batch, so hidden from all lists)`
        : `${student.name} removed from ${batch.name}`);
      setSelectedStudent(null);
      loadData(true);
    } finally {
      setRemovingBatchId(null);
    }
  }

  /* ─── Export CSV Handler ────────────────────────────────────────────────── */
  function exportCSV() {
    if (filteredStudents.length === 0) {
      toast.error("No students to export");
      return;
    }

    const headers = [
      "Student Name",
      "Roll No",
      "Batch",
      "Class Level",
      "Student Phone",
      "Student Email",
      "Parent Name",
      "Parent Phone",
      "Access Code",
      "Attendance %",
    ];

    const rows = filteredStudents.map((s) => [
      `"${(s.name || "").replace(/"/g, '""')}"`,
      `"${(s.roll_no || "").replace(/"/g, '""')}"`,
      `"${(s.batch_name || "").replace(/"/g, '""')}"`,
      `"${(s.class_level || "").replace(/"/g, '""')}"`,
      `"${(s.phone || "").replace(/"/g, '""')}"`,
      `"${(s.email || "").replace(/"/g, '""')}"`,
      `"${(s.parent_name || "").replace(/"/g, '""')}"`,
      `"${(s.parent_phone || "").replace(/"/g, '""')}"`,
      `"${(s.access_code || "").replace(/"/g, '""')}"`,
      s.attendance_pct !== null && s.attendance_pct !== undefined
        ? `"${s.attendance_pct}%"`
        : `"N/A"`,
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    const batchSlug =
      selectedBatchId === "all"
        ? "all_batches"
        : (batches.find((b) => b.id === selectedBatchId)?.name || "batch").toLowerCase().replace(/\s+/g, "_");
    link.setAttribute(
      "download",
      `student_roster_${batchSlug}_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Roster exported to CSV");
  }

  /* ─── Copy to Clipboard ─────────────────────────────────────────────────── */
  function copyText(text: string, id: string, label: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success(`Copied ${label} to clipboard`);
    setTimeout(() => setCopiedId(null), 2000);
  }

  /* ─── Guardian Contact Edit ─────────────────────────────────────────────── */
  function startEditGuardian(s: StudentRecord) {
    setGuardianForm({
      parent_name: s.parent_name || "",
      // stored as "+91XXXXXXXXXX"; the field edits the 10 digits
      parent_phone: indianMobile10(s.parent_phone) || "",
    });
    setEditGuardian(true);
  }

  async function saveGuardian() {
    if (!selectedStudent) return;
    const typed = guardianForm.parent_phone.trim();
    // An empty field clears the number; anything else must be a real 10-digit Indian mobile,
    // or the wa.me link it produces would be dead.
    let stored: string | null = null;
    if (typed) {
      stored = toStoredParentPhone(typed);
      if (!stored) {
        toast.error("Enter a valid 10-digit mobile number (starting 6-9)");
        return;
      }
    }
    setSavingGuardian(true);
    const patch = { parent_name: guardianForm.parent_name.trim() || null, parent_phone: stored };
    const { error } = await supabase.from("students").update(patch).eq("id", selectedStudent.id);
    setSavingGuardian(false);
    if (error) {
      // stu_update lets through admin / the department's HOD / the section's class teacher only
      console.error("guardian update:", error);
      toast.error(error.message || "Could not save the parent contact");
      return;
    }
    setStudents((prev) => prev.map((s) => (s.id === selectedStudent.id ? { ...s, ...patch } : s)));
    setSelectedStudent((prev) => (prev ? { ...prev, ...patch } : prev));
    setEditGuardian(false);
    toast.success("Parent contact saved");
  }

  /* ─── WhatsApp Parent ───────────────────────────────────────────────────── */
  function openWhatsApp(student: StudentRecord) {
    const rawNumber = student.parent_phone || student.phone;
    if (!rawNumber) {
      toast.error("No phone number recorded for this student");
      return;
    }
    openWa(`Hello, this is regarding ${student.name} (${student.batch_name || "Class"}) from ${instituteName}.`, rawNumber);
  }

  /* ─── Filtered and Sorted Students ──────────────────────────────────────── */
  const filteredStudents = useMemo(() => {
    let result = [...students];

    // Batch Filter
    if (selectedBatchId !== "all") {
      result = result.filter((s) => inBatch(s, selectedBatchId));
    }

    // Attendance Filter
    if (attendanceFilter === "good") {
      result = result.filter((s) => s.attendance_pct !== null && s.attendance_pct >= 75);
    } else if (attendanceFilter === "warning") {
      result = result.filter((s) => s.attendance_pct !== null && s.attendance_pct < 75);
    }

    // Search Filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (s) =>
          (s.name && s.name.toLowerCase().includes(q)) ||
          (s.roll_no && s.roll_no.toLowerCase().includes(q)) ||
          (s.phone && s.phone.includes(q)) ||
          (s.parent_phone && s.parent_phone.includes(q)) ||
          (s.parent_name && s.parent_name.toLowerCase().includes(q)) ||
          (s.email && s.email.toLowerCase().includes(q)) ||
          (s.batch_name && s.batch_name.toLowerCase().includes(q)) ||
          (s.access_code && s.access_code.includes(q))
      );
    }

    // Sorting
    result.sort((a, b) => {
      switch (sortBy) {
        case "name-asc":
          return a.name.localeCompare(b.name);
        case "name-desc":
          return b.name.localeCompare(a.name);
        case "roll-asc":
          return (a.roll_no || "").localeCompare(b.roll_no || "", undefined, {
            numeric: true,
          });
        case "roll-desc":
          return (b.roll_no || "").localeCompare(a.roll_no || "", undefined, {
            numeric: true,
          });
        case "att-desc":
          return (b.attendance_pct ?? -1) - (a.attendance_pct ?? -1);
        case "att-asc":
          return (a.attendance_pct ?? 101) - (b.attendance_pct ?? 101);
        default:
          return 0;
      }
    });

    return result;
  }, [students, selectedBatchId, attendanceFilter, searchQuery, sortBy]);

  // Summary Metrics
  const metrics = useMemo(() => {
    const total = filteredStudents.length;
    const withParentPhone = filteredStudents.filter((s) => s.parent_phone).length;
    const withRollNo = filteredStudents.filter((s) => s.roll_no).length;
    const withAttendance = filteredStudents.filter(
      (s) => s.attendance_pct !== null && s.attendance_pct !== undefined
    );
    const avgAttendance =
      withAttendance.length > 0
        ? Math.round(
            withAttendance.reduce((acc, s) => acc + (s.attendance_pct || 0), 0) /
              withAttendance.length
          )
        : null;

    return { total, withParentPhone, withRollNo, avgAttendance };
  }, [filteredStudents]);

  /* ─── Avatar Initials Generator ─────────────────────────────────────────── */
  function getInitials(name: string) {
    if (!name) return "ST";
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  /* ─── Render Nothing if not in institute ────────────────────────────────── */
  if (!loading && !instituteId) {
    return null; // Handled by InstituteTeacherPanel above
  }

  /* ─── Render ────────────────────────────────────────────────────────────── */
  return (
    <div className="space-y-6">
      {/* ─── Header & Top Actions ────────────────────────────────────────── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-900/90 rounded-[24px] p-5 sm:p-6 border border-slate-100 dark:border-white/10 shadow-sm">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-orange-50 dark:bg-orange-500/10 text-[#FF7043] flex items-center justify-center font-bold">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xl sm:text-2xl font-black text-slate-800 dark:text-white tracking-tight">
                  Student Directory
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-orange-500 text-white shadow-sm">
                  {students.length} Total
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                Manage, contact, and monitor students enrolled in your assigned batches
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center flex-wrap gap-2.5 self-start md:self-auto">
          {/* Refresh Button */}
          <button
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="p-2.5 rounded-xl border border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-all flex items-center justify-center disabled:opacity-50"
            title="Refresh student list"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin text-[#FF7043]" : ""}`} />
          </button>

          {/* Export CSV Button */}
          <button
            onClick={exportCSV}
            disabled={filteredStudents.length === 0}
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm flex items-center gap-2 transition-all shadow-sm disabled:opacity-50"
          >
            <Download className="w-4 h-4 text-slate-500" />
            <span>Export CSV</span>
          </button>

          {/* Quick Take Attendance */}
          {onNavigateTab && (
            <button
              onClick={() => onNavigateTab("attendance")}
              className="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-sm flex items-center gap-2 transition-all"
            >
              <CalendarCheck className="w-4 h-4 text-[#FF7043]" />
              <span>Mark Attendance</span>
            </button>
          )}

          {/* Add Student Button — anyone who may change a batch's student list (rosterBatches) */}
          {canAddStudents && (
            <button
              onClick={() => setShowAddModal(true)}
              className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#FF7043] to-[#F4511E] hover:from-[#F4511E] hover:to-[#E64A19] text-white font-bold text-xs sm:text-sm flex items-center gap-2 transition-all shadow-md shadow-orange-500/20 active:scale-95"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              <span>Add Student</span>
            </button>
          )}
        </div>
      </div>

      {/* ─── Metric Stats Bar ────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Metric 1 */}
        <div className="bg-white dark:bg-slate-900/90 rounded-[20px] p-4 sm:p-5 border border-slate-100 dark:border-white/10 shadow-sm relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Filtered Students
            </span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center text-xs">
              <Users className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-white">
            {metrics.total}
          </div>
          <p className="text-[11px] font-medium text-slate-400 mt-1 truncate">
            {selectedBatchId === "all" ? "Across all batches" : "In current batch"}
          </p>
        </div>

        {/* Metric 2 */}
        <div className="bg-white dark:bg-slate-900/90 rounded-[20px] p-4 sm:p-5 border border-slate-100 dark:border-white/10 shadow-sm relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Active Batches
            </span>
            <div className="w-7 h-7 rounded-lg bg-orange-50 dark:bg-orange-500/10 text-[#FF7043] flex items-center justify-center text-xs">
              <Layers className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-white">
            {batches.length}
          </div>
          <p className="text-[11px] font-medium text-slate-400 mt-1 truncate">
            Assigned to your profile
          </p>
        </div>

        {/* Metric 3 */}
        <div className="bg-white dark:bg-slate-900/90 rounded-[20px] p-4 sm:p-5 border border-slate-100 dark:border-white/10 shadow-sm relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Parent Contacted
            </span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-xs">
              <Phone className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-white">
            {metrics.withParentPhone}
            <span className="text-xs font-bold text-slate-400 ml-1.5 font-sans">
              ({metrics.total > 0 ? Math.round((metrics.withParentPhone / metrics.total) * 100) : 0}%)
            </span>
          </div>
          <p className="text-[11px] font-medium text-slate-400 mt-1 truncate">
            With parent mobile number
          </p>
        </div>

        {/* Metric 4 */}
        <div className="bg-white dark:bg-slate-900/90 rounded-[20px] p-4 sm:p-5 border border-slate-100 dark:border-white/10 shadow-sm relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Avg Attendance
            </span>
            <div className="w-7 h-7 rounded-lg bg-purple-50 dark:bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center text-xs">
              <CalendarCheck className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-white">
            {metrics.avgAttendance !== null ? `${metrics.avgAttendance}%` : "—"}
          </div>
          <p className="text-[11px] font-medium text-slate-400 mt-1 truncate">
            {metrics.avgAttendance !== null ? "Across recorded sessions" : "No sessions marked yet"}
          </p>
        </div>
      </div>

      {/* ─── Search, Batch Filters & Controls ────────────────────────────── */}
      <div className="bg-white dark:bg-slate-900/90 rounded-[24px] p-4 sm:p-5 border border-slate-100 dark:border-white/10 shadow-sm space-y-4">
        {/* Row 1: Search & View Options */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Search Box */}
          <div className="relative flex-1 max-w-lg">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by student name, roll no, parent phone, or access code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-white/10 text-sm text-slate-800 dark:text-white placeholder:text-slate-400 outline-none focus:border-[#FF7043] focus:ring-2 focus:ring-[#FF7043]/20 transition-all font-medium"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Right Controls: Sort & View Mode */}
          <div className="flex items-center gap-2">
            {/* Sort Selector */}
            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-white/10 rounded-xl px-2.5 py-1.5">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
              >
                <option value="name-asc" className="dark:bg-slate-800">Name (A → Z)</option>
                <option value="name-desc" className="dark:bg-slate-800">Name (Z → A)</option>
                <option value="roll-asc" className="dark:bg-slate-800">Roll No (Low → High)</option>
                <option value="roll-desc" className="dark:bg-slate-800">Roll No (High → Low)</option>
                <option value="att-desc" className="dark:bg-slate-800">Attendance (Highest)</option>
                <option value="att-asc" className="dark:bg-slate-800">Attendance (Lowest)</option>
              </select>
            </div>

            {/* View Mode Toggle */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              <button
                onClick={() => setViewMode("list")}
                className={`p-1.5 rounded-lg transition-all ${
                  viewMode === "list"
                    ? "bg-white dark:bg-slate-700 text-[#FF7043] shadow-xs"
                    : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                }`}
                title="Table view"
              >
                <List className="w-4 h-4" />
              </button>
              <button
                onClick={() => setViewMode("grid")}
                className={`p-1.5 rounded-lg transition-all ${
                  viewMode === "grid"
                    ? "bg-white dark:bg-slate-700 text-[#FF7043] shadow-xs"
                    : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                }`}
                title="Card grid view"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: Batch Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-1 scrollbar-none text-xs">
          <span className="text-[11px] font-black uppercase text-slate-400 tracking-wider flex items-center gap-1 shrink-0 mr-1">
            <Filter className="w-3 h-3" /> Batch:
          </span>

          {/* All Batches Pill */}
          <button
            onClick={() => setSelectedBatchId("all")}
            className={`px-3 py-1.5 rounded-full font-bold transition-all shrink-0 flex items-center gap-1.5 ${
              selectedBatchId === "all"
                ? "bg-[#FF7043] text-white shadow-sm"
                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
            }`}
          >
            <span>All Batches</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                selectedBatchId === "all"
                  ? "bg-white/30 text-white"
                  : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
              }`}
            >
              {students.length}
            </span>
          </button>

          {/* Individual Batch Pills */}
          {batches.map((b) => {
            const count = students.filter((s) => inBatch(s, b.id)).length;
            const isSelected = selectedBatchId === b.id;
            return (
              <button
                key={b.id}
                onClick={() => setSelectedBatchId(b.id)}
                className={`px-3 py-1.5 rounded-full font-bold transition-all shrink-0 flex items-center gap-1.5 ${
                  isSelected
                    ? "bg-[#FF7043] text-white shadow-sm"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                <span>{b.name}</span>
                {b.class_level && (
                  <span className="opacity-75 text-[10px]">({b.class_level})</span>
                )}
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                    isSelected
                      ? "bg-white/30 text-white"
                      : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}

          <div className="h-4 w-px bg-slate-200 dark:bg-white/10 shrink-0 mx-1" />

          {/* Attendance Quick Filters */}
          <button
            onClick={() =>
              setAttendanceFilter((prev) => (prev === "good" ? "all" : "good"))
            }
            className={`px-3 py-1.5 rounded-full font-bold transition-all shrink-0 flex items-center gap-1 text-[11px] ${
              attendanceFilter === "good"
                ? "bg-emerald-600 text-white shadow-sm"
                : "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100"
            }`}
          >
            <CheckCircle2 className="w-3 h-3" />
            <span>Good (≥75%)</span>
          </button>

          <button
            onClick={() =>
              setAttendanceFilter((prev) => (prev === "warning" ? "all" : "warning"))
            }
            className={`px-3 py-1.5 rounded-full font-bold transition-all shrink-0 flex items-center gap-1 text-[11px] ${
              attendanceFilter === "warning"
                ? "bg-rose-600 text-white shadow-sm"
                : "bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 hover:bg-rose-100"
            }`}
          >
            <AlertCircle className="w-3 h-3" />
            <span>Defaulters (&lt;75%)</span>
          </button>
        </div>
      </div>

      {/* ─── Students List Render ────────────────────────────────────────── */}
      {loading ? (
        /* Loading Skeletons */
        <div className="bg-white dark:bg-slate-900/90 rounded-[24px] p-6 border border-slate-100 dark:border-white/10 shadow-sm space-y-4">
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 animate-pulse flex items-center px-4 gap-4"
            >
              <div className="w-10 h-10 rounded-xl bg-slate-200 dark:bg-slate-700" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-40 bg-slate-200 dark:bg-slate-700 rounded" />
                <div className="h-3 w-24 bg-slate-200 dark:bg-slate-700 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredStudents.length === 0 ? (
        /* Empty State */
        <div className="bg-white dark:bg-slate-900/90 rounded-[24px] p-12 border border-slate-100 dark:border-white/10 shadow-sm text-center">
          <div className="w-16 h-16 rounded-3xl bg-orange-50 dark:bg-orange-500/10 text-[#FF7043] flex items-center justify-center mx-auto mb-4">
            <Users className="w-8 h-8" />
          </div>
          <h4 className="text-lg font-bold text-slate-800 dark:text-white mb-1">
            {noScope
              ? (HOD_ENABLED ? "No batch is assigned to you yet — contact your HOD" : "No batch is assigned to you yet — contact your admin")
              : students.length === 0
              ? "No students enrolled yet"
              : "No students match your filter"}
          </h4>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto mb-6">
            {noScope
              ? (HOD_ENABLED
                  ? "When your HOD assigns you as a subject or class teacher for a section, its students will appear here."
                  : "When your admin assigns you to a batch, its students will appear here.")
              : students.length === 0
              ? (HOD_ENABLED
                  ? "Your assigned batches currently have no enrolled students. Ask your HOD or institute administrator to add them."
                  : "This batch has no students yet. Ask your admin to add them.")
              : "Try adjusting your search query, batch filter, or attendance status to find who you're looking for."}
          </p>
          {students.length === 0 ? (
            canAddStudents && !noScope && <button
              onClick={() => setShowAddModal(true)}
              className="px-5 py-2.5 rounded-xl bg-[#FF7043] text-white font-bold text-sm shadow-md hover:bg-[#F4511E] transition-all inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Enroll First Student</span>
            </button>
          ) : (
            <button
              onClick={() => {
                setSearchQuery("");
                setSelectedBatchId("all");
                setAttendanceFilter("all");
              }}
              className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs hover:bg-slate-200 transition-all"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : viewMode === "list" ? (
        /* ─── List / Table View ─────────────────────────────────────────── */
        <div className="bg-white dark:bg-slate-900/90 rounded-[24px] border border-slate-100 dark:border-white/10 shadow-sm overflow-hidden">
          {/* Table Header (Hidden on small mobile) */}
          <div className="hidden md:grid grid-cols-12 gap-3 px-6 py-3.5 bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-100 dark:border-white/5 text-[11px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
            <div className="col-span-4">Student Details</div>
            <div className="col-span-2">Roll No & Batch</div>
            <div className="col-span-2">Parent Contact</div>
            <div className="col-span-2">Attendance</div>
            <div className="col-span-2 text-right">Actions</div>
          </div>

          {/* Student Rows */}
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {filteredStudents.map((s) => {
              const attColor =
                s.attendance_pct === null
                  ? "text-slate-400 bg-slate-100 dark:bg-slate-800"
                  : s.attendance_pct >= 75
                  ? "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10"
                  : "text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10";

              return (
                <div
                  key={s.id}
                  onClick={() => navigate(`/institute/students/${s.id}`)}
                  className="px-4 sm:px-6 py-4 flex flex-col md:grid md:grid-cols-12 gap-3 md:gap-3 items-start md:items-center hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer group"
                >
                  {/* Column 1: Student Avatar + Name + Email */}
                  <div className="md:col-span-4 flex items-center gap-3 w-full">
                    <div className="w-10 h-10 rounded-2xl bg-[#FFF1EC] dark:bg-orange-500/20 text-[#FF7043] flex items-center justify-center font-black text-sm shrink-0 shadow-xs border border-orange-200/50 dark:border-orange-500/20">
                      {getInitials(s.name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-bold text-slate-800 dark:text-white truncate group-hover:text-[#FF7043] transition-colors">
                          {s.name}
                        </p>
                        {s.gender === "female" && (
                          <span className="text-[10px] text-pink-500 font-bold">👧</span>
                        )}
                        {s.access_code && (
                          <span
                            onClick={(e) => {
                              e.stopPropagation();
                              copyText(s.access_code!, s.id, "Access Code");
                            }}
                            className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200/60 dark:border-amber-500/20 hover:bg-amber-100 transition-colors"
                            title="Click to copy student portal access code"
                          >
                            🔑 {s.access_code}
                            {copiedId === s.id ? (
                              <Check className="w-2.5 h-2.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-2.5 h-2.5 opacity-60" />
                            )}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 truncate mt-0.5">
                        {s.email || (s.phone ? `Ph: ${s.phone}` : "No direct email/phone")}
                      </p>
                    </div>
                  </div>

                  {/* Column 2: Roll Number & Batch */}
                  <div className="md:col-span-2 flex items-center gap-2 flex-wrap w-full md:w-auto">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-xs font-bold border border-slate-200/60 dark:border-white/10">
                      {s.roll_no ? `#${s.roll_no}` : "No Roll"}
                    </span>
                    <span className="text-xs font-bold text-[#FF7043] bg-orange-50 dark:bg-orange-500/10 px-2 py-0.5 rounded-md truncate max-w-[130px]">
                      {s.batch_name}
                    </span>
                    {s.class_level && (
                      <span className="text-[10px] font-medium text-slate-400">
                        {s.class_level}
                      </span>
                    )}
                  </div>

                  {/* Column 3: Parent Contact */}
                  <div className="md:col-span-2 text-xs w-full md:w-auto">
                    {s.parent_phone ? (
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-700 dark:text-slate-300 truncate">
                          {s.parent_phone}
                        </span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openWhatsApp(s);
                          }}
                          className="p-1 rounded-md text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/20 transition-colors"
                          title="Message parent on WhatsApp"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </button>
                        <a
                          href={`tel:${s.parent_phone}`}
                          onClick={(e) => e.stopPropagation()}
                          className="p-1 rounded-md text-slate-400 hover:text-[#FF7043] hover:bg-orange-50 transition-colors"
                          title="Call parent"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    ) : (
                      <span className="text-slate-400 italic">No parent phone</span>
                    )}
                    {s.parent_name && (
                      <p className="text-[11px] text-slate-400 truncate">
                        P: {s.parent_name}
                      </p>
                    )}
                  </div>

                  {/* Column 4: Attendance */}
                  <div className="md:col-span-2 w-full md:w-auto">
                    {s.attendance_pct !== null && s.attendance_pct !== undefined ? (
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-xs font-black ${attColor}`}
                          >
                            {s.attendance_pct}%
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {s.present_sessions}/{s.total_sessions} days
                          </span>
                        </div>
                        <div className="w-24 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              s.attendance_pct >= 75 ? "bg-emerald-500" : "bg-rose-500"
                            }`}
                            style={{ width: `${Math.min(s.attendance_pct, 100)}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No logs yet</span>
                    )}
                  </div>

                  {/* Column 5: Action Buttons */}
                  <div className="md:col-span-2 flex items-center justify-end gap-1.5 w-full md:w-auto mt-2 md:mt-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedStudent(s);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold transition-all flex items-center gap-1"
                      title="Quick details"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Quick View</span>
                    </button>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/institute/students/${s.id}`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-orange-50 hover:bg-[#FF7043] dark:bg-orange-500/10 dark:hover:bg-[#FF7043] text-[#FF7043] hover:text-white text-xs font-bold transition-all flex items-center gap-1 group/btn"
                    >
                      <span>Report</span>
                      <ExternalLink className="w-3 h-3 group-hover/btn:translate-x-0.5 transition-transform" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* ─── Card Grid View ────────────────────────────────────────────── */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredStudents.map((s) => {
            const attColor =
              s.attendance_pct === null
                ? "text-slate-400 bg-slate-100 dark:bg-slate-800"
                : s.attendance_pct >= 75
                ? "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10"
                : "text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10";

            return (
              <div
                key={s.id}
                onClick={() => navigate(`/institute/students/${s.id}`)}
                className="bg-white dark:bg-slate-900/90 rounded-[24px] p-5 border border-slate-100 dark:border-white/10 shadow-sm hover:border-[#FF7043]/40 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between group"
              >
                <div>
                  {/* Top card bar: Avatar + Name + Roll */}
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-[#FFF1EC] dark:bg-orange-500/20 text-[#FF7043] flex items-center justify-center font-black text-base shrink-0 shadow-xs border border-orange-200/50 dark:border-orange-500/20">
                        {getInitials(s.name)}
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-slate-800 dark:text-white group-hover:text-[#FF7043] transition-colors leading-tight">
                          {s.name}
                        </h4>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {s.batch_name} {s.class_level ? `· ${s.class_level}` : ""}
                        </p>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[11px] font-bold shrink-0">
                      {s.roll_no ? `#${s.roll_no}` : "No Roll"}
                    </span>
                  </div>

                  {/* Badges row: Access code & Attendance */}
                  <div className="flex items-center gap-2 flex-wrap mb-4">
                    {s.access_code && (
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          copyText(s.access_code!, s.id, "Access Code");
                        }}
                        className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200/60 dark:border-amber-500/20 hover:bg-amber-100 transition-colors"
                      >
                        🔑 {s.access_code}
                      </span>
                    )}

                    {s.attendance_pct !== null && s.attendance_pct !== undefined ? (
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${attColor}`}>
                        {s.attendance_pct}% Attendance ({s.present_sessions}/{s.total_sessions})
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400 italic">No attendance yet</span>
                    )}
                  </div>

                  {/* Contact Info Box */}
                  <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300 mb-4">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Parent Contact:</span>
                      <span className="font-bold truncate max-w-[150px]">
                        {s.parent_phone || "Not recorded"}
                      </span>
                    </div>
                    {s.parent_name && (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">Parent Name:</span>
                        <span className="font-medium truncate max-w-[150px]">{s.parent_name}</span>
                      </div>
                    )}
                    {s.email && (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">Email:</span>
                        <span className="truncate max-w-[150px]">{s.email}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Bottom Actions */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-white/5">
                  <div className="flex items-center gap-1">
                    {s.parent_phone && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openWhatsApp(s);
                        }}
                        className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 hover:bg-emerald-100 transition-colors"
                        title="WhatsApp parent"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </button>
                    )}
                    {s.parent_phone && (
                      <a
                        href={`tel:${s.parent_phone}`}
                        onClick={(e) => e.stopPropagation()}
                        className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-[#FF7043] transition-colors"
                        title="Call parent"
                      >
                        <PhoneCall className="w-4 h-4" />
                      </a>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedStudent(s);
                      }}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold transition-all"
                    >
                      Details
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/institute/students/${s.id}`);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#FF7043] hover:bg-[#F4511E] text-white text-xs font-bold transition-all shadow-sm flex items-center gap-1"
                    >
                      <span>Report</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ─── Quick Details Modal ─────────────────────────────────────────── */}
      {selectedStudent && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in"
          onClick={() => setSelectedStudent(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-[28px] max-w-lg w-full p-6 sm:p-7 shadow-2xl border border-slate-100 dark:border-white/10 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/5">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#FFF5F2] text-[#FF7043] flex items-center justify-center font-black text-lg">
                  {getInitials(selectedStudent.name)}
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-800 dark:text-white">
                    {selectedStudent.name}
                  </h3>
                  <p className="text-xs text-slate-400 font-medium">
                    {selectedStudent.batch_name} · {selectedStudent.class_level || "Class"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedStudent(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content Grid */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <span className="text-[10px] font-bold text-slate-400 uppercase">Roll Number</span>
                <p className="font-bold text-slate-800 dark:text-white text-sm mt-0.5">
                  {selectedStudent.roll_no || "Not assigned"}
                </p>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <span className="text-[10px] font-bold text-slate-400 uppercase">Student Portal Key</span>
                <div className="flex items-center justify-between mt-0.5">
                  <p className="font-bold text-amber-600 dark:text-amber-400 text-sm">
                    {selectedStudent.access_code ? `🔑 ${selectedStudent.access_code}` : "None"}
                  </p>
                  {selectedStudent.access_code && (
                    <button
                      onClick={() =>
                        copyText(selectedStudent.access_code!, "modal", "Access Code")
                      }
                      className="p-1 text-slate-400 hover:text-slate-600"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Parent Contact</span>
                  {canEditGuardian(selectedStudent) && !editGuardian && (
                    <button
                      onClick={() => startEditGuardian(selectedStudent)}
                      className="text-[10px] font-bold text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Edit
                    </button>
                  )}
                </div>
                <p className="font-bold text-slate-800 dark:text-white text-sm mt-0.5 tabular-nums">
                  {maskParentPhone(selectedStudent.parent_phone) || "Not recorded"}
                </p>
                {selectedStudent.parent_name && (
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    ({selectedStudent.parent_name})
                  </p>
                )}
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <span className="text-[10px] font-bold text-slate-400 uppercase">Attendance Standing</span>
                <p className="font-bold text-slate-800 dark:text-white text-sm mt-0.5">
                  {selectedStudent.attendance_pct !== null && selectedStudent.attendance_pct !== undefined
                    ? `${selectedStudent.attendance_pct}% (${selectedStudent.present_sessions}/${selectedStudent.total_sessions})`
                    : "No records yet"}
                </p>
              </div>

              <div className="col-span-2 p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <span className="text-[10px] font-bold text-slate-400 uppercase">Direct Contact</span>
                <p className="font-medium text-slate-700 dark:text-slate-300 mt-0.5">
                  Phone: {selectedStudent.phone || "—"} · Email: {selectedStudent.email || "—"}
                </p>
              </div>

              {editGuardian && (
                <div className="col-span-2 p-3 rounded-xl border border-blue-200 bg-blue-50/60 dark:border-blue-500/20 dark:bg-blue-950/20">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Edit Parent Contact</span>
                  <div className="mt-2 space-y-2">
                    <div>
                      <label htmlFor="g-name" className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        Guardian Name
                      </label>
                      <input
                        id="g-name"
                        type="text"
                        value={guardianForm.parent_name}
                        onChange={(e) => setGuardianForm((f) => ({ ...f, parent_name: e.target.value }))}
                        placeholder="Parent / Guardian name"
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 dark:border-white/10 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="g-phone" className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        Parent WhatsApp Number
                      </label>
                      <div className="mt-1 flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-400">+91</span>
                        <input
                          id="g-phone"
                          type="tel"
                          inputMode="numeric"
                          maxLength={10}
                          value={guardianForm.parent_phone}
                          // digits only, so the 10-digit rule is what the teacher sees while typing
                          onChange={(e) =>
                            setGuardianForm((f) => ({ ...f, parent_phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))
                          }
                          placeholder="10-digit mobile number"
                          className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-xs tabular-nums text-slate-800 dark:border-white/10 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                      <p className="mt-1 text-[10px] text-slate-400">
                        Saved as +91XXXXXXXXXX. Leave empty to remove the number.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        onClick={saveGuardian}
                        disabled={savingGuardian}
                        className="px-4 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-40"
                      >
                        {savingGuardian ? "Saving…" : "Save"}
                      </button>
                      <button
                        onClick={() => setEditGuardian(false)}
                        className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Remove from one of my batches (teacher_remove_student) */}
            {(() => {
              const removable = rosterBatches.filter((b) => inBatch(selectedStudent, b.id));
              return removable.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {removable.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => handleRemoveStudent(selectedStudent, b)}
                      disabled={removingBatchId !== null}
                      className="px-3 py-2 rounded-xl border border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400 text-xs font-bold hover:bg-red-50 dark:hover:bg-red-500/10 flex items-center gap-1.5 transition-all disabled:opacity-50"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                      <span>{removingBatchId === b.id ? "Removing…" : `Remove from ${b.name}`}</span>
                    </button>
                  ))}
                </div>
              );
            })()}

            {/* Modal Actions */}
            <div className="flex items-center justify-between gap-3 pt-2">
              {selectedStudent.parent_phone ? (
                <button
                  onClick={() => openWhatsApp(selectedStudent)}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-2 transition-all shadow-sm"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>WhatsApp Parent</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                {canEditStudent(selectedStudent) && (
                  <button
                    onClick={() => setEditStudent(selectedStudent)}
                    className="px-4 py-2.5 rounded-xl border border-blue-200 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 text-xs font-bold hover:bg-blue-50 dark:hover:bg-blue-500/10"
                  >
                    Edit details
                  </button>
                )}
                <button
                  onClick={() => setSelectedStudent(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Close
                </button>
                <button
                  onClick={() => navigate(`/institute/students/${selectedStudent.id}`)}
                  className="px-4 py-2.5 rounded-xl bg-[#FF7043] hover:bg-[#F4511E] text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all"
                >
                  <span>Open Full Report Card</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {editStudent && (
        <TeacherStudentEditModal
          student={editStudent}
          onSaved={(patch) => onStudentEdited(editStudent.id, patch)}
          onClose={() => setEditStudent(null)}
        />
      )}

      {/* ─── Add Student Modal ───────────────────────────────────────────── */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-[28px] max-w-lg w-full p-6 sm:p-7 shadow-2xl border border-slate-100 dark:border-white/10 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-orange-50 dark:bg-orange-500/10 text-[#FF7043] flex items-center justify-center">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-800 dark:text-white">
                    Enroll New Student
                  </h3>
                  <p className="text-xs text-slate-400">
                    Add a student to your assigned batches
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleAddStudent} className="space-y-4">
              {/* Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Aarav Sharma"
                  value={addForm.name}
                  onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-sm font-medium outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                />
              </div>

              {/* Batch & Roll No */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Batch <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={addForm.batch_id}
                    onChange={(e) => {
                      const sel = rosterBatches.find((b) => b.id === e.target.value);
                      setAddForm({
                        ...addForm,
                        batch_id: e.target.value,
                        class_level: sel?.class_level || addForm.class_level,
                      });
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-xs font-bold outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                  >
                    {rosterBatches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} {b.class_level ? `(${b.class_level})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Roll Number
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 23ECE01"
                    value={addForm.roll_no}
                    onChange={(e) => setAddForm({ ...addForm, roll_no: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-sm font-medium outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {/* Class Level & Gender */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Class / Year
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 1st Year, Class 10"
                    value={addForm.class_level}
                    onChange={(e) => setAddForm({ ...addForm, class_level: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-sm font-medium outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Gender
                  </label>
                  <select
                    value={addForm.gender}
                    onChange={(e) => setAddForm({ ...addForm, gender: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-xs font-bold outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              {/* Parent Details */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Parent / Guardian Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Rajesh Sharma"
                    value={addForm.parent_name}
                    onChange={(e) => setAddForm({ ...addForm, parent_name: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-sm font-medium outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Parent Phone (WhatsApp)
                  </label>
                  <input
                    type="tel"
                    placeholder="e.g. 9876543210"
                    value={addForm.parent_phone}
                    onChange={(e) => setAddForm({ ...addForm, parent_phone: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-sm font-medium outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {/* Phone & Email */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Student Phone (Optional)
                  </label>
                  <input
                    type="tel"
                    placeholder="e.g. 9876543210"
                    value={addForm.phone}
                    onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-sm font-medium outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Student Email (Optional)
                  </label>
                  <input
                    type="email"
                    placeholder="student@example.com"
                    value={addForm.email}
                    onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-sm font-medium outline-none focus:border-[#FF7043] text-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {/* Modal Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  disabled={submittingAdd}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 font-bold text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingAdd}
                  className="px-5 py-2.5 rounded-xl bg-[#FF7043] hover:bg-[#F4511E] text-white font-bold text-xs shadow-md disabled:opacity-50 flex items-center gap-1.5"
                >
                  {submittingAdd ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Enrolling...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Confirm & Enroll</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

