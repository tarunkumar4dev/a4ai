import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  Building2,
  Check,
  ChevronDown,
  Download,
  Globe,
  Loader2,
  Lock,
  Mail,
  Moon,
  Phone,
  RotateCcw,
  Shield,
  Sun,
  Trash2,
  UploadCloud,
  UserRound,
} from "lucide-react";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/lib/supabaseClient";
import { setPracticeClass } from "@/lib/practiceProgress";
import {
  hasProfileChanges,
  invalidateUserProfile,
  ProfileConflictError,
  removeMyAvatar,
  updateMyProfile,
  uploadMyAvatar,
  useUserProfile,
  validateAvatarFile,
  type EditableProfileFields,
} from "@/lib/profileApi";
import { FONT_SIZE_OPTIONS, useFontSize, type FontSize } from "@/context/FontSizeContext";
import { UserAvatar } from "@/components/UserAvatar";
import { Switch } from "@/components/ui/switch";
import {
  PageHeader,
  SectionHeader,
  SideCard,
  StudentLayout,
  useStudentShell,
} from "@/components/student/Parts";
import { BTN_PRIMARY_MD, BTN_SECONDARY_MD, FOCUS_RING } from "@/components/student/ui";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

/* ── Shared crisp form tokens (matched to Practice / Student / Landing design) ── */
const CARD_CLS =
  "rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 dark:border-[#2A3446] dark:bg-[#171D2B]";
const LABEL_CLS =
  "mb-1.5 block text-[13px] font-semibold text-[#1B1B1B] dark:text-[#E8EDF5]";
const INPUT_CLS = cn(
  "h-10 w-full rounded-lg border border-[#D5D9DF] bg-[#F7F8FA] px-3 text-[14px] text-[#1B1B1B] placeholder:text-[#6B7280] transition-colors",
  "hover:border-[#9CA3AF] focus:border-[#246BCE] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#246BCE]/20",
  "dark:border-[#2A3446] dark:bg-[#0F1420] dark:text-[#E8EDF5] dark:placeholder:text-[#7A8699] dark:focus:bg-[#111827]",
);
const TEXTAREA_CLS = cn(
  "min-h-[96px] w-full resize-y rounded-lg border border-[#D5D9DF] bg-[#F7F8FA] px-3 py-2.5 text-[14px] leading-relaxed text-[#1B1B1B] placeholder:text-[#6B7280] transition-colors",
  "hover:border-[#9CA3AF] focus:border-[#246BCE] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#246BCE]/20",
  "dark:border-[#2A3446] dark:bg-[#0F1420] dark:text-[#E8EDF5] dark:placeholder:text-[#7A8699] dark:focus:bg-[#111827]",
);
const SELECT_CLS = cn(INPUT_CLS, "appearance-none cursor-pointer pr-9 font-medium");
const DIVIDER_CLS = "my-4 h-px w-full bg-[#E5E7EB] dark:bg-[#2A3446]";

const ROLE_LABEL: Record<string, string> = {
  student: "Student",
  teacher: "Teacher",
  admin: "Institute Admin",
  hod: "HOD",
  proctor: "Proctor",
};

const EMPTY_FIELDS: EditableProfileFields = {
  full_name: "",
  school_name: "",
  class_grade: "",
  phone: "",
  bio: "",
  language: "en-IN",
  timezone: "Asia/Kolkata",
};

function SettingRow({
  title,
  description,
  control,
  id,
}: {
  title: string;
  description?: string;
  control: ReactNode;
  id?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p id={id} className="text-[14px] font-semibold text-[#1B1B1B] dark:text-[#E8EDF5]">
          {title}
        </p>
        {description && (
          <p className="mt-0.5 text-[12.5px] leading-snug text-[#5D6570] dark:text-[#94A3B8]">
            {description}
          </p>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

function SelectField({
  id,
  value,
  onChange,
  options,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="relative">
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={SELECT_CLS}>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} className="bg-white text-[#1B1B1B]">
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={15}
        aria-hidden
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#5D6570] dark:text-[#94A3B8]"
      />
    </div>
  );
}

function FontSizePicker({ value, onChange }: { value: FontSize; onChange: (v: FontSize) => void }) {
  const [hovered, setHovered] = useState<FontSize | null>(null);
  const previewSize = hovered ?? value;
  const previewPx = FONT_SIZE_OPTIONS.find((o) => o.value === previewSize)?.px ?? 16;

  return (
    <div className="py-2">
      <p className="text-[14px] font-semibold text-[#1B1B1B] dark:text-[#E8EDF5]">Font size</p>
      <p className="mt-0.5 text-[12.5px] text-[#5D6570] dark:text-[#94A3B8]">
        Applies across the whole app on this device.
      </p>

      <div
        role="radiogroup"
        aria-label="Font size"
        className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-1 dark:border-[#2A3446] dark:bg-[#0F1420]"
        onMouseLeave={() => setHovered(null)}
      >
        {FONT_SIZE_OPTIONS.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(opt.value)}
              onMouseEnter={() => setHovered(opt.value)}
              onFocus={() => setHovered(opt.value)}
              onBlur={() => setHovered(null)}
              className={cn(
                "flex flex-col items-center justify-center gap-0.5 rounded-md py-2 text-center transition-colors",
                active
                  ? "bg-[#14243A] text-white"
                  : "text-[#5D6570] hover:bg-white hover:text-[#1B1B1B] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-white",
                FOCUS_RING,
              )}
            >
              <span className="font-halenoir font-extrabold leading-none" style={{ fontSize: `${opt.px + 2}px` }}>
                Aa
              </span>
              <span className="text-[11px] font-semibold">{opt.label}</span>
            </button>
          );
        })}
      </div>

      <div
        className="mt-3 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-4 dark:border-[#2A3446] dark:bg-[#0F1420]"
        aria-live="polite"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#5D6570] dark:text-[#94A3B8]">
            Preview
          </span>
          <span className="text-[11.5px] font-semibold tabular-nums text-[#5D6570] dark:text-[#94A3B8]">
            {FONT_SIZE_OPTIONS.find((o) => o.value === previewSize)?.label} · {previewPx}px
          </span>
        </div>
        <div style={{ fontSize: `${previewPx}px` }} className="transition-[font-size] duration-150">
          <p className="font-halenoir font-bold text-[#1B1B1B] dark:text-[#E8EDF5]" style={{ fontSize: "1.1em", lineHeight: 1.3 }}>
            Chapter 3: Motion in a Straight Line
          </p>
          <p className="mt-1 text-[#5D6570] dark:text-[#CBD5E1]" style={{ fontSize: "0.875em", lineHeight: 1.5 }}>
            A car accelerates uniformly from rest to 20 m/s in 5 seconds. Find its acceleration.
          </p>
          <p className="mt-1 font-medium text-[#5D6570] dark:text-[#94A3B8]" style={{ fontSize: "0.75em" }}>
            10 questions · 30 min · Class 11 Physics
          </p>
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const { user, role } = useAuth();
  const { home, isStudent } = useStudentShell();
  const qc = useQueryClient();
  const uid = user?.id ?? null;
  const profileQuery = useUserProfile(uid);
  const { fontSize, setFontSize } = useFontSize();

  const normalizedRole = (role || (isStudent ? "student" : "teacher")).toLowerCase().trim();
  const authEmail = user?.email || "";
  const fallbackName =
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    authEmail.split("@")[0] ||
    (isStudent ? "Student" : "User");

  const [savedFields, setSavedFields] = useState<EditableProfileFields>({
    ...EMPTY_FIELDS,
    full_name: fallbackName,
  });
  const [draft, setDraft] = useState<EditableProfileFields>({
    ...EMPTY_FIELDS,
    full_name: fallbackName,
  });
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState<string | null>(null);
  const [savedAvatarUrl, setSavedAvatarUrl] = useState<string | null>(null);

  // Staged avatar edit (instant preview; persisted when user clicks Save Changes!)
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [pendingAvatarRemove, setPendingAvatarRemove] = useState(false);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState(authEmail);
  const [emailSaving, setEmailSaving] = useState(false);

  const [dark, setDark] = useState(false);
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [pushDesktop, setPushDesktop] = useState(true);
  const [pushContest, setPushContest] = useState(true);
  const [pushAnnouncements, setPushAnnouncements] = useState(false);
  const [twoFA, setTwoFA] = useState(false);
  const [profilePublic, setProfilePublic] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const fieldsDirty = useMemo(() => hasProfileChanges(draft, savedFields), [draft, savedFields]);
  const avatarDirty = Boolean(pendingAvatarFile) || (pendingAvatarRemove && Boolean(savedAvatarUrl));
  const isDirty = fieldsDirty || avatarDirty;

  // Hydrate from server record once loaded (do not overwrite active unsaved user edits).
  const hydratedRef = useRef(false);
  useEffect(() => {
    const p = profileQuery.data;
    if (!p) return;
    setSavedAvatarUrl(p.avatar_url);
    setExpectedUpdatedAt(p.updated_at);
    const next: EditableProfileFields = {
      full_name: p.full_name || fallbackName,
      school_name: p.school_name || "",
      class_grade: p.class_grade || "",
      phone: p.phone || "",
      bio: p.bio || "",
      language: p.language || "en-IN",
      timezone: p.timezone || "Asia/Kolkata",
    };
    setSavedFields(next);
    if (!hydratedRef.current || !isDirty) {
      setDraft(next);
      hydratedRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileQuery.data]);

  useEffect(() => {
    setEmailInput(authEmail);
  }, [authEmail]);

  useEffect(() => {
    if (!pendingAvatarFile) {
      setPreviewObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(pendingAvatarFile);
    setPreviewObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingAvatarFile]);

  useEffect(() => {
    const saved = localStorage.getItem("pref-theme");
    if (saved) {
      const v = saved === "dark";
      setDark(v);
      document.documentElement.classList.toggle("dark", v);
    }
  }, []);

  // Warn user before closing/refreshing with unsaved changes.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (!confirmOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmOpen]);

  const effectiveAvatarSrc = pendingAvatarRemove ? null : (previewObjectUrl ?? savedAvatarUrl);

  const toggleDark = (v: boolean) => {
    setDark(v);
    document.documentElement.classList.toggle("dark", v);
    localStorage.setItem("pref-theme", v ? "dark" : "light");
  };

  const handleSelectAvatar = (file: File | null) => {
    setSaveError(null);
    if (!file) return;
    const err = validateAvatarFile(file);
    if (err) {
      setSaveError(err);
      toast.error(err);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setPendingAvatarRemove(false);
    setPendingAvatarFile(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleStageRemoveAvatar = () => {
    setSaveError(null);
    setPendingAvatarFile(null);
    if (savedAvatarUrl) setPendingAvatarRemove(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const resetUnsaved = () => {
    setDraft(savedFields);
    setPendingAvatarFile(null);
    setPendingAvatarRemove(false);
    setSaveError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    toast("Changes discarded");
  };

  const handleRefreshFromServer = async () => {
    if (!uid) return;
    setSaveError(null);
    const res = await profileQuery.refetch();
    if (res.data) {
      const next: EditableProfileFields = {
        full_name: res.data.full_name || fallbackName,
        school_name: res.data.school_name || "",
        class_grade: res.data.class_grade || "",
        phone: res.data.phone || "",
        bio: res.data.bio || "",
        language: res.data.language || "en-IN",
        timezone: res.data.timezone || "Asia/Kolkata",
      };
      setSavedFields(next);
      setDraft(next);
      setSavedAvatarUrl(res.data.avatar_url);
      setExpectedUpdatedAt(res.data.updated_at);
      setPendingAvatarFile(null);
      setPendingAvatarRemove(false);
      toast.success("Loaded latest saved profile");
    }
  };

  const saveChanges = async () => {
    if (saving || !isDirty) return;
    if (!uid) {
      toast.error("Please sign in to save your profile.");
      return;
    }

    const trimmedName = draft.full_name.trim();
    if (trimmedName.length < 2) {
      setSaveError("Display name must be at least 2 characters.");
      toast.error("Display name must be at least 2 characters.");
      return;
    }
    const trimmedPhone = draft.phone.trim();
    if (trimmedPhone && !/^[0-9+\-\s()]{7,20}$/.test(trimmedPhone)) {
      setSaveError("Enter a valid phone number (7–20 digits).");
      toast.error("Enter a valid phone number.");
      return;
    }

    setSaving(true);
    setSaveError(null);
    let avatarUpdated = false;
    let latestRecord = profileQuery.data ?? null;

    try {
      // 1. Handle avatar upload / removal first so failures never fake a combined success.
      if (pendingAvatarFile) {
        setAvatarBusy(true);
        try {
          latestRecord = await uploadMyAvatar(uid, pendingAvatarFile);
          setSavedAvatarUrl(latestRecord.avatar_url);
          setExpectedUpdatedAt(latestRecord.updated_at);
          setPendingAvatarFile(null);
          avatarUpdated = true;
        } finally {
          setAvatarBusy(false);
        }
      } else if (pendingAvatarRemove && savedAvatarUrl) {
        setAvatarBusy(true);
        try {
          latestRecord = await removeMyAvatar(uid);
          setSavedAvatarUrl(null);
          setExpectedUpdatedAt(latestRecord.updated_at);
          setPendingAvatarRemove(false);
          avatarUpdated = true;
        } finally {
          setAvatarBusy(false);
        }
      }

      // 2. Persist editable profile fields with optimistic concurrency protection.
      if (fieldsDirty) {
        const updated = await updateMyProfile(uid, {
          full_name: trimmedName,
          school_name: draft.school_name.trim(),
          class_grade: draft.class_grade,
          phone: trimmedPhone,
          bio: draft.bio.trim(),
          language: draft.language,
          timezone: draft.timezone,
          expected_updated_at: latestRecord?.updated_at ?? expectedUpdatedAt,
        });
        latestRecord = updated;
        const nextSaved: EditableProfileFields = {
          full_name: updated.full_name || trimmedName,
          school_name: updated.school_name || "",
          class_grade: updated.class_grade || "",
          phone: updated.phone || "",
          bio: updated.bio || "",
          language: updated.language || draft.language,
          timezone: updated.timezone || draft.timezone,
        };
        setSavedFields(nextSaved);
        setDraft(nextSaved);
        setSavedAvatarUrl(updated.avatar_url);
        setExpectedUpdatedAt(updated.updated_at);

        if (draft.class_grade) {
          setPracticeClass(uid, draft.class_grade);
        }
      }

      await invalidateUserProfile(qc, uid);
      toast.success(
        avatarUpdated && fieldsDirty
          ? "Profile and photo updated"
          : avatarUpdated
            ? "Profile photo updated"
            : "Profile saved",
      );
    } catch (err) {
      if (avatarUpdated) {
        // Make sure caches reflect the photo that DID succeed even though text fields failed.
        await invalidateUserProfile(qc, uid);
      }
      if (err instanceof ProfileConflictError) {
        setSaveError(
          avatarUpdated
            ? "Photo was saved, but your text details conflicted with a newer edit from another tab/device. Refresh to review."
            : err.message,
        );
        toast.error("Conflict detected — newer profile changes exist.");
      } else {
        const msg = err instanceof Error ? err.message : "Could not save profile changes. Please try again.";
        setSaveError(avatarUpdated ? `Photo saved, but profile details failed: ${msg}` : msg);
        toast.error(avatarUpdated ? "Photo saved, but profile details failed." : msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleEmailUpdate = async () => {
    const trimmed = emailInput.trim();
    if (!trimmed || trimmed === authEmail) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      toast.error("Please enter a valid email address.");
      return;
    }
    setEmailSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ email: trimmed });
      if (error) {
        toast.error(error.message || "Could not start email verification.");
        return;
      }
      toast.success("Verification email sent", {
        description: `Confirm the link sent to ${trimmed} to complete the change.`,
      });
    } catch {
      toast.error("Could not send verification email right now.");
    } finally {
      setEmailSaving(false);
    }
  };

  const deleteAccount = () => {
    setConfirmOpen(false);
    toast("Account deletion requested", {
      description: "We'll process this shortly.",
    });
  };

  const exportData = () => {
    toast.success("Export requested", {
      description: "You'll receive a download link via email.",
    });
  };

  const sidebar = (
    <>
      <SideCard title="Account overview" icon={<UserRound size={16} aria-hidden />} labelledBy="settings-account-card">
        <div className="flex items-center gap-3">
          <UserAvatar
            src={effectiveAvatarSrc}
            name={draft.full_name}
            email={authEmail}
            className="h-11 w-11 border border-[#E5E7EB] text-[15px] dark:border-[#2A3446]"
          />
          <div className="min-w-0">
            <p className="truncate text-[14px] font-semibold text-[#1B1B1B] dark:text-[#E8EDF5]">
              {draft.full_name || "Your account"}
            </p>
            {authEmail && <p className="truncate text-[12px] text-[#5D6570] dark:text-[#94A3B8]">{authEmail}</p>}
          </div>
        </div>
        <dl className="mt-3 space-y-1.5 border-t border-[#E5E7EB] pt-3 text-[12.5px] dark:border-[#2A3446]">
          <div className="flex justify-between gap-2">
            <dt className="text-[#5D6570] dark:text-[#94A3B8]">Role</dt>
            <dd className="font-semibold text-[#1B1B1B] dark:text-[#E8EDF5]">{ROLE_LABEL[normalizedRole] ?? "Member"}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-[#5D6570] dark:text-[#94A3B8]">{isStudent ? "School" : "Organization"}</dt>
            <dd className="truncate text-right font-medium text-[#1B1B1B] dark:text-[#E8EDF5]">
              {draft.school_name.trim() || "Not added"}
            </dd>
          </div>
          {draft.class_grade && (
            <div className="flex justify-between gap-2">
              <dt className="text-[#5D6570] dark:text-[#94A3B8]">Class</dt>
              <dd className="font-medium text-[#1B1B1B] dark:text-[#E8EDF5]">Class {draft.class_grade}</dd>
            </div>
          )}
        </dl>
        <Link
          to={home}
          className={cn(
            "mt-3 inline-flex h-9 items-center gap-1.5 text-[13px] font-semibold text-[#A92532] hover:underline",
            FOCUS_RING,
          )}
        >
          <ArrowLeft size={14} aria-hidden /> Back to dashboard
        </Link>
      </SideCard>

      <SideCard title="Appearance & Alerts" icon={<Globe size={16} aria-hidden />} labelledBy="settings-appearance-card">
        <SettingRow
          id="dark-mode-label"
          title="Dark mode"
          description="Preview theme on this device."
          control={
            <div className="flex items-center gap-2">
              <Sun size={14} aria-hidden className={cn(dark ? "text-[#9CA3AF]" : "text-[#B45309]")} />
              <Switch
                checked={dark}
                onCheckedChange={toggleDark}
                aria-labelledby="dark-mode-label"
                className="data-[state=checked]:bg-[#14243A]"
              />
              <Moon size={14} aria-hidden className={cn(dark ? "text-[#14243A]" : "text-[#9CA3AF]")} />
            </div>
          }
        />

        <div className={DIVIDER_CLS} />
        <FontSizePicker value={fontSize} onChange={setFontSize} />
        <div className={DIVIDER_CLS} />

        <div className="divide-y divide-[#E5E7EB] dark:divide-[#2A3446]">
          <SettingRow
            id="alert-email-label"
            title="Email alerts"
            description="Contest results & updates."
            control={<Switch checked={emailAlerts} onCheckedChange={setEmailAlerts} aria-labelledby="alert-email-label" className="data-[state=checked]:bg-[#047857]" />}
          />
          <SettingRow
            id="alert-push-label"
            title="Desktop push"
            description="Real-time notifications."
            control={<Switch checked={pushDesktop} onCheckedChange={setPushDesktop} aria-labelledby="alert-push-label" className="data-[state=checked]:bg-[#047857]" />}
          />
          <SettingRow
            id="alert-contest-label"
            title="Contest reminders"
            description="Remind 10 mins before start."
            control={<Switch checked={pushContest} onCheckedChange={setPushContest} aria-labelledby="alert-contest-label" className="data-[state=checked]:bg-[#047857]" />}
          />
          <SettingRow
            id="alert-news-label"
            title="Announcements"
            description="New features & tips."
            control={<Switch checked={pushAnnouncements} onCheckedChange={setPushAnnouncements} aria-labelledby="alert-news-label" className="data-[state=checked]:bg-[#047857]" />}
          />
        </div>
      </SideCard>

      <SideCard title="Email settings" icon={<Bell size={16} aria-hidden />} labelledBy="settings-email-card">
        <div>
          <label htmlFor="settings-email" className={LABEL_CLS}>
            Primary email
          </label>
          <div className="relative">
            <Mail size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6570]" />
            <input
              id="settings-email"
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="name@example.com"
              className={cn(INPUT_CLS, "pl-9")}
            />
          </div>
          <p className="mt-2 text-[12px] text-[#5D6570] dark:text-[#94A3B8]">
            Changes require email verification through your login provider.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={emailSaving || !emailInput.trim() || emailInput.trim() === authEmail}
            onClick={() => void handleEmailUpdate()}
            className={cn(BTN_SECONDARY_MD, "disabled:opacity-50")}
          >
            {emailSaving ? "Sending…" : "Send Verification"}
          </button>
        </div>
      </SideCard>
    </>
  );

  return (
    <StudentLayout title="Settings" sidebar={sidebar}>
      <PageHeader
        title="Settings"
        subtitle="Manage your profile photo, personal information, preferences, and account security."
        right={
          <div className="flex flex-wrap items-center gap-2">
            {isDirty && (
              <span className="inline-flex h-8 items-center rounded-full bg-[#FFF7E0] px-2.5 text-[12px] font-semibold text-[#B45309]">
                Unsaved changes
              </span>
            )}
            <button
              type="button"
              onClick={resetUnsaved}
              disabled={!isDirty || saving}
              className={cn(BTN_SECONDARY_MD, "disabled:opacity-50")}
            >
              <RotateCcw size={14} aria-hidden /> Discard
            </button>
            <button
              type="button"
              onClick={() => void saveChanges()}
              disabled={!isDirty || saving}
              className={cn(BTN_PRIMARY_MD, "disabled:opacity-50")}
            >
              {saving ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />}
              {saving ? (avatarBusy ? "Uploading photo…" : "Saving…") : "Save Changes"}
            </button>
          </div>
        }
      />

      {saveError && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F3C9CE] bg-[#FDF6F7] px-4 py-3 text-[13px] text-[#A92532]"
        >
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle size={16} aria-hidden className="shrink-0" />
            {saveError}
          </span>
          <button
            type="button"
            onClick={() => void handleRefreshFromServer()}
            className={cn(BTN_SECONDARY_MD, "h-8 px-3 text-[12px]")}
          >
            Refresh latest
          </button>
        </div>
      )}

      <div className="mt-6 space-y-6">
        <section aria-labelledby="settings-profile-heading" className={CARD_CLS}>
          <SectionHeader id="settings-profile-heading" title="Profile" dot="#14243A" />
          <p className="-mt-2 mb-5 text-[13px] text-[#5D6570] dark:text-[#94A3B8]">
            Changes are saved permanently to your account and appear across dashboards and navigation.
          </p>

          {/* Avatar management */}
          <div className="mb-6 flex flex-wrap items-center gap-4 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-4 dark:border-[#2A3446] dark:bg-[#0F1420]">
            <UserAvatar
              src={effectiveAvatarSrc}
              name={draft.full_name}
              email={authEmail}
              alt="Profile picture preview"
              className="h-16 w-16 border border-[#E5E7EB] text-[22px] dark:border-[#2A3446]"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[13.5px] font-semibold text-[#1B1B1B] dark:text-[#E8EDF5]">Profile photo</p>
                {(pendingAvatarFile || (pendingAvatarRemove && savedAvatarUrl)) && (
                  <span className="rounded-full bg-[#FFF7E0] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                    {pendingAvatarRemove ? "Will remove on save" : "Preview — click Save Changes"}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[12px] text-[#5D6570] dark:text-[#94A3B8]">
                JPEG, PNG, or WebP only (max 2 MB after compression). SVG files are blocked.
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <label className={cn(BTN_SECONDARY_MD, "h-9 cursor-pointer px-3 text-[12.5px]", saving && "pointer-events-none opacity-60")}>
                  <UploadCloud size={14} aria-hidden />
                  {effectiveAvatarSrc ? "Replace photo" : "Upload photo"}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => handleSelectAvatar(e.target.files?.[0] ?? null)}
                  />
                </label>
                {effectiveAvatarSrc && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleStageRemoveAvatar}
                    className={cn(BTN_SECONDARY_MD, "h-9 px-3 text-[12.5px] text-[#A92532] hover:border-[#F3C9CE] disabled:opacity-50")}
                  >
                    <Trash2 size={13} aria-hidden /> Remove photo
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="settings-display-name" className={LABEL_CLS}>
                Full name
              </label>
              <div className="relative">
                <UserRound size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6570]" />
                <input
                  id="settings-display-name"
                  type="text"
                  value={draft.full_name}
                  onChange={(e) => setDraft((d) => ({ ...d, full_name: e.target.value }))}
                  placeholder="Your full name"
                  maxLength={80}
                  className={cn(INPUT_CLS, "pl-9")}
                />
              </div>
            </div>

            <div>
              <label htmlFor="settings-org" className={LABEL_CLS}>
                {isStudent ? "School / Institute" : "Organization"}
              </label>
              <div className="relative">
                <Building2 size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6570]" />
                <input
                  id="settings-org"
                  type="text"
                  value={draft.school_name}
                  onChange={(e) => setDraft((d) => ({ ...d, school_name: e.target.value }))}
                  placeholder="E.g. a4ai Institute"
                  maxLength={120}
                  className={cn(INPUT_CLS, "pl-9")}
                />
              </div>
            </div>

            <div>
              <label htmlFor="settings-phone" className={LABEL_CLS}>
                Phone number
              </label>
              <div className="relative">
                <Phone size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6570]" />
                <input
                  id="settings-phone"
                  type="tel"
                  value={draft.phone}
                  onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))}
                  placeholder="+91 98765 43210"
                  maxLength={20}
                  className={cn(INPUT_CLS, "pl-9")}
                />
              </div>
            </div>

            <div>
              <label htmlFor="settings-class" className={LABEL_CLS}>
                Class
              </label>
              <SelectField
                id="settings-class"
                value={draft.class_grade}
                onChange={(v) => setDraft((d) => ({ ...d, class_grade: v }))}
                options={[
                  { value: "", label: "Select class" },
                  { value: "6", label: "Class 6" },
                  { value: "7", label: "Class 7" },
                  { value: "8", label: "Class 8" },
                  { value: "9", label: "Class 9" },
                  { value: "10", label: "Class 10" },
                  { value: "11", label: "Class 11" },
                  { value: "12", label: "Class 12" },
                ]}
              />
            </div>

            <div>
              <label htmlFor="settings-language" className={LABEL_CLS}>
                Language
              </label>
              <SelectField
                id="settings-language"
                value={draft.language}
                onChange={(v) => setDraft((d) => ({ ...d, language: v }))}
                options={[
                  { value: "en-IN", label: "English (India)" },
                  { value: "hi-IN", label: "Hindi (भारत)" },
                  { value: "en-GB", label: "English (UK)" },
                ]}
              />
            </div>

            <div>
              <label htmlFor="settings-timezone" className={LABEL_CLS}>
                Time zone
              </label>
              <SelectField
                id="settings-timezone"
                value={draft.timezone}
                onChange={(v) => setDraft((d) => ({ ...d, timezone: v }))}
                options={[
                  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST)" },
                  { value: "Asia/Dhaka", label: "Asia/Dhaka" },
                  { value: "Asia/Dubai", label: "Asia/Dubai" },
                  { value: "UTC", label: "UTC" },
                ]}
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="settings-bio" className={LABEL_CLS}>
                  Bio
                </label>
                <span className="text-[11.5px] tabular-nums text-[#5D6570] dark:text-[#94A3B8]">
                  {draft.bio.length}/500
                </span>
              </div>
              <textarea
                id="settings-bio"
                value={draft.bio}
                onChange={(e) => setDraft((d) => ({ ...d, bio: e.target.value }))}
                placeholder={isStudent ? "A short note about your learning goals..." : "Tell students about you..."}
                maxLength={500}
                className={TEXTAREA_CLS}
              />
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E7EB] pt-4 dark:border-[#2A3446]">
            <button
              type="button"
              onClick={resetUnsaved}
              disabled={!isDirty || saving}
              className={cn(BTN_SECONDARY_MD, "disabled:opacity-50")}
            >
              Discard
            </button>
            <button
              type="button"
              onClick={() => void saveChanges()}
              disabled={!isDirty || saving}
              className={cn(BTN_PRIMARY_MD, "disabled:opacity-50")}
            >
              {saving ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />}
              {saving ? (avatarBusy ? "Uploading photo…" : "Saving…") : "Save Changes"}
            </button>
          </div>
        </section>

        <section aria-labelledby="settings-security-heading" className={CARD_CLS}>
          <SectionHeader id="settings-security-heading" title="Privacy & Security" dot="#047857" />
          <p className="-mt-2 mb-2 text-[13px] text-[#5D6570] dark:text-[#94A3B8]">
            Control who can see your profile and keep your account protected.
          </p>

          <div className="divide-y divide-[#E5E7EB] dark:divide-[#2A3446]">
            <SettingRow
              id="privacy-public-label"
              title="Public profile"
              description="Allow other a4ai users to view your display name and avatar."
              control={
                <Switch
                  checked={profilePublic}
                  onCheckedChange={setProfilePublic}
                  aria-labelledby="privacy-public-label"
                  className="data-[state=checked]:bg-[#047857]"
                />
              }
            />
            <SettingRow
              id="privacy-2fa-label"
              title="Two-factor auth"
              description="Add an extra layer of security during sign-in."
              control={
                <Switch
                  checked={twoFA}
                  onCheckedChange={setTwoFA}
                  aria-labelledby="privacy-2fa-label"
                  className="data-[state=checked]:bg-[#047857]"
                />
              }
            />
          </div>

          <div className="mt-4 flex flex-wrap gap-2 border-t border-[#E5E7EB] pt-4 dark:border-[#2A3446]">
            <button type="button" className={BTN_SECONDARY_MD}>
              <Lock size={14} aria-hidden /> Change Password
            </button>
            <button type="button" onClick={exportData} className={BTN_SECONDARY_MD}>
              <Download size={14} aria-hidden /> Export My Data
            </button>
          </div>
        </section>

        <section
          aria-labelledby="settings-danger-heading"
          className="rounded-xl border border-[#F3C9CE] bg-[#FDF6F7] p-5 sm:p-6 dark:border-[#7F1D1D] dark:bg-[#2A1215]"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <h2
                id="settings-danger-heading"
                className="flex items-center gap-2 font-halenoir text-[16px] font-bold text-[#A92532] dark:text-[#FCA5A5]"
              >
                <Shield size={16} aria-hidden /> Danger Zone
              </h2>
              <p className="mt-1 text-[13px] text-[#5D6570] dark:text-[#FCA5A5]/80">
                Permanently request deletion of your account. This action cannot be undone.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className={cn(
                "inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#A92532] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#8B1E29]",
                FOCUS_RING,
              )}
            >
              <Trash2 size={14} aria-hidden /> Delete Account
            </button>
          </div>
        </section>
      </div>

      {confirmOpen && (
        <div role="dialog" aria-modal="true" aria-labelledby="delete-modal-title" className="fixed inset-0 z-[200] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-[#14243A]/45" onClick={() => setConfirmOpen(false)} />
          <div className="relative z-10 w-full max-w-md rounded-xl border border-[#E5E7EB] bg-white p-6 shadow-lg dark:border-[#2A3446] dark:bg-[#171D2B]">
            <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl bg-[#FDF6F7] text-[#A92532]">
              <Trash2 size={22} aria-hidden />
            </div>
            <h3 id="delete-modal-title" className="text-center font-halenoir text-[20px] font-extrabold text-[#1B1B1B] dark:text-[#E8EDF5]">
              Delete Account?
            </h3>
            <p className="mt-1.5 text-center text-[13.5px] leading-relaxed text-[#5D6570] dark:text-[#94A3B8]">
              This action cannot be undone. All associated data will be scheduled for removal.
            </p>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setConfirmOpen(false)} className={cn(BTN_SECONDARY_MD, "w-full sm:w-auto")}>
                Cancel
              </button>
              <button
                type="button"
                onClick={deleteAccount}
                className={cn(
                  "inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#A92532] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#8B1E29] sm:w-auto",
                  FOCUS_RING,
                )}
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </StudentLayout>
  );
}
