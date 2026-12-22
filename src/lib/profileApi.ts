// Single source of truth for reading, updating, and managing user profile & avatar photos.
// Backed by FastAPI /api/v1/profile/* with clean fallback to Supabase RPC + Storage (owner-only RLS).
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { getBackendApiBase } from "@/lib/apiBase";
import { compressImage } from "@/lib/imageCompress";
import { supabase } from "@/lib/supabaseClient";

export const AVATAR_BUCKET = "avatars";
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB strict server limit (post-compression)
export const MAX_RAW_AVATAR_BYTES = 8 * 1024 * 1024; // 8 MB pre-compression cap
export const ALLOWED_AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
const ALLOWED_EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export interface UserProfileRecord {
  id: string;
  full_name: string | null;
  school_name: string | null;
  class_grade: string | null;
  phone: string | null;
  bio: string | null;
  language: string;
  timezone: string;
  avatar_url: string | null;
  avatar_path: string | null;
  role?: string | null;
  updated_at: string | null;
}

export interface EditableProfileFields {
  full_name: string;
  school_name: string;
  class_grade: string;
  phone: string;
  bio: string;
  language: string;
  timezone: string;
}

export class ProfileConflictError extends Error {
  latestProfile: UserProfileRecord | null;
  constructor(message: string, latestProfile: UserProfileRecord | null) {
    super(message);
    this.name = "ProfileConflictError";
    this.latestProfile = latestProfile;
  }
}

export function validateAvatarFile(file: File): string | null {
  const nameLower = (file.name || "").toLowerCase();
  if (nameLower.endsWith(".svg") || nameLower.endsWith(".svgz") || file.type === "image/svg+xml") {
    return "SVG files are not allowed. Please choose a JPEG, PNG, or WebP image.";
  }
  if (!ALLOWED_AVATAR_TYPES.includes(file.type as (typeof ALLOWED_AVATAR_TYPES)[number])) {
    return "Only JPEG, PNG, and WebP images are supported.";
  }
  if (file.size <= 0) {
    return "The selected file is empty.";
  }
  if (file.size > MAX_RAW_AVATAR_BYTES) {
    return "Please choose an image smaller than 8 MB.";
  }
  return null;
}

export async function prepareAvatarBlob(file: File): Promise<{ blob: Blob; mime: string; ext: string }> {
  const err = validateAvatarFile(file);
  if (err) throw new Error(err);
  // Downscale cleanly to 512 px max side so avatars stay crisp and tiny (~30–120 KB).
  const compressed = await compressImage(file, 512, 0.82);
  const outMime = ALLOWED_EXT_BY_MIME[compressed.type] ? compressed.type : "image/jpeg";
  const outExt = ALLOWED_EXT_BY_MIME[outMime] ?? "jpg";
  if (compressed.blob.size > MAX_AVATAR_BYTES) {
    throw new Error("Compressed image is still larger than 2 MB. Please choose a smaller photo.");
  }
  return { blob: compressed.blob, mime: outMime, ext: outExt };
}

export function normalizeProfileRow(uid: string, raw: Record<string, unknown> | null | undefined): UserProfileRecord {
  const r = raw ?? {};
  return {
    id: typeof r.id === "string" ? r.id : uid,
    full_name: typeof r.full_name === "string" ? r.full_name : null,
    school_name: typeof r.school_name === "string" ? r.school_name : null,
    class_grade: typeof r.class_grade === "string" ? r.class_grade : null,
    phone: typeof r.phone === "string" ? r.phone : null,
    bio: typeof r.bio === "string" ? r.bio : null,
    language: typeof r.language === "string" && r.language ? r.language : "en-IN",
    timezone: typeof r.timezone === "string" && r.timezone ? r.timezone : "Asia/Kolkata",
    avatar_url: typeof r.avatar_url === "string" && r.avatar_url ? r.avatar_url : null,
    avatar_path: typeof r.avatar_path === "string" && r.avatar_path ? r.avatar_path : null,
    role: typeof r.role === "string" ? r.role : null,
    updated_at: typeof r.updated_at === "string" ? r.updated_at : null,
  };
}

export function hasProfileChanges(draft: EditableProfileFields, saved: EditableProfileFields): boolean {
  return (
    draft.full_name.trim() !== saved.full_name.trim() ||
    draft.school_name.trim() !== saved.school_name.trim() ||
    draft.class_grade !== saved.class_grade ||
    draft.phone.trim() !== saved.phone.trim() ||
    draft.bio.trim() !== saved.bio.trim() ||
    draft.language !== saved.language ||
    draft.timezone !== saved.timezone
  );
}

export function profileKeys(uid: string | null) {
  return ["profile", uid ?? "-"] as const;
}

export async function invalidateUserProfile(qc: QueryClient, uid: string | null | undefined) {
  if (!uid) return;
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["profile", uid] }),
    qc.invalidateQueries({ queryKey: ["student", uid, "profile"] }),
    qc.invalidateQueries({ queryKey: ["leaderboard"] }),
    qc.invalidateQueries({ queryKey: ["student-leaderboard"] }),
  ]);
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await fetch(`${getBackendApiBase()}/v1/profile${path}`, {
        ...init,
        signal: ctrl.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.headers ?? {}),
        },
      });
      if (res.status === 404 || res.status >= 502) return null;
      return res;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

export async function fetchMyProfile(uid: string): Promise<UserProfileRecord> {
  const apiRes = await apiFetch("/me");
  if (apiRes && apiRes.ok) {
    const body = (await apiRes.json().catch(() => null)) as { profile?: Record<string, unknown> } | null;
    if (body?.profile) return normalizeProfileRow(uid, body.profile);
  }

  const rpc = await supabase.rpc("get_my_profile");
  if (!rpc.error && rpc.data && typeof rpc.data === "object") {
    return normalizeProfileRow(uid, rpc.data as Record<string, unknown>);
  }

  // Fallback for environments before migration 58
  const ext = await supabase
    .from("profiles")
    .select("id, full_name, school_name, class_grade, phone, bio, language, timezone, avatar_url, avatar_path, role, updated_at")
    .eq("id", uid)
    .maybeSingle();
  if (!ext.error && ext.data) return normalizeProfileRow(uid, ext.data as Record<string, unknown>);

  const legacy = await supabase
    .from("profiles")
    .select("id, full_name, school_name, class_grade, updated_at")
    .eq("id", uid)
    .maybeSingle();
  if (!legacy.error && legacy.data) return normalizeProfileRow(uid, legacy.data as Record<string, unknown>);

  const minimal = await supabase
    .from("profiles")
    .select("id, full_name, school_name")
    .eq("id", uid)
    .maybeSingle();
  if (minimal.error) throw minimal.error;
  return normalizeProfileRow(uid, minimal.data as Record<string, unknown>);
}

export async function updateMyProfile(
  uid: string,
  patch: Partial<EditableProfileFields> & { expected_updated_at?: string | null },
): Promise<UserProfileRecord> {
  const apiRes = await apiFetch("/me", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (apiRes) {
    const body = (await apiRes.json().catch(() => ({}))) as {
      ok?: boolean;
      profile?: Record<string, unknown>;
      detail?: { code?: string; message?: string; profile?: Record<string, unknown> } | string;
    };
    if (apiRes.status === 409) {
      const detailObj = typeof body.detail === "object" && body.detail ? body.detail : null;
      throw new ProfileConflictError(
        detailObj?.message || "Your profile was updated elsewhere. Refresh to review the latest changes.",
        detailObj?.profile ? normalizeProfileRow(uid, detailObj.profile) : null,
      );
    }
    if (apiRes.ok && body.profile) {
      return normalizeProfileRow(uid, body.profile);
    }
    if (apiRes.status >= 400 && apiRes.status < 500) {
      const msg = typeof body.detail === "string" ? body.detail : body.detail?.message || "Invalid profile details.";
      throw new Error(msg);
    }
  }

  // Fallback to hardened RPC
  const rpc = await supabase.rpc("update_my_profile", {
    p_full_name: patch.full_name ?? null,
    p_school_name: patch.school_name ?? null,
    p_set_school: patch.school_name !== undefined,
    p_class_grade: patch.class_grade ?? null,
    p_set_class: patch.class_grade !== undefined,
    p_phone: patch.phone ?? null,
    p_set_phone: patch.phone !== undefined,
    p_bio: patch.bio ?? null,
    p_set_bio: patch.bio !== undefined,
    p_language: patch.language ?? null,
    p_timezone: patch.timezone ?? null,
    p_expected_updated_at: patch.expected_updated_at ?? null,
  });
  if (!rpc.error && rpc.data && typeof rpc.data === "object") {
    const res = rpc.data as { ok?: boolean; code?: string; profile?: Record<string, unknown> };
    if (res.code === "conflict") {
      throw new ProfileConflictError(
        "Your profile was updated elsewhere. Refresh to review the latest changes.",
        res.profile ? normalizeProfileRow(uid, res.profile) : null,
      );
    }
    if (!res.ok) throw new Error("Please check your entered profile fields and try again.");
    return normalizeProfileRow(uid, res.profile);
  }

  // Pre-migration 58 compatibility fallback (persists core name/school/class)
  if (patch.full_name !== undefined) {
    const fallbackRpc = await supabase.rpc("save_my_student_profile", {
      p_full_name: patch.full_name,
      p_school_name: patch.school_name || null,
      p_class_grade: patch.class_grade || null,
    });
    if (fallbackRpc.error) throw new Error("Could not save profile changes. Please try again.");
  }
  return fetchMyProfile(uid);
}

export async function uploadMyAvatar(uid: string, file: File): Promise<UserProfileRecord> {
  const { blob, mime, ext } = await prepareAvatarBlob(file);

  // Prefer backend upload (magic-byte check + atomic orphan cleanup).
  const fd = new FormData();
  fd.append("file", blob, `avatar.${ext}`);
  const apiRes = await apiFetch("/avatar", { method: "POST", body: fd });
  if (apiRes) {
    const body = (await apiRes.json().catch(() => ({}))) as {
      ok?: boolean;
      profile?: Record<string, unknown>;
      detail?: string;
    };
    if (apiRes.ok && body.profile) {
      return normalizeProfileRow(uid, body.profile);
    }
    if (apiRes.status >= 400 && apiRes.status < 500) {
      throw new Error(typeof body.detail === "string" ? body.detail : "Invalid image file.");
    }
  }

  // Direct owner-scoped Supabase Storage fallback (RLS enforces `<uid>/...`).
  const rand = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : String(Date.now());
  const path = `${uid}/${rand}.${ext}`;
  const up = await supabase.storage.from(AVATAR_BUCKET).upload(path, blob, {
    contentType: mime,
    upsert: false,
  });
  if (up.error) {
    const rawMsg = (up.error.message || "").toLowerCase();
    if (rawMsg.includes("bucket") && rawMsg.includes("not found")) {
      throw new Error("Profile photo storage is not set up yet. Run migration 58_profile_avatars_and_settings.sql in Supabase first.");
    }
    if (rawMsg.includes("mime") || rawMsg.includes("content") || rawMsg.includes("invalid")) {
      throw new Error("Only JPEG, PNG, and WebP images are allowed.");
    }
    if (rawMsg.includes("size") || rawMsg.includes("large")) {
      throw new Error("Profile image must be 2 MB or smaller.");
    }
    if (rawMsg.includes("policy") || rawMsg.includes("permission") || rawMsg.includes("unauthorized") || rawMsg.includes("403")) {
      throw new Error("You do not have permission to upload to profile storage. Run migration 58_profile_avatars_and_settings.sql in Supabase.");
    }
    throw new Error("Could not upload profile photo. Check your connection and try again.");
  }
  const { data: urlData } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);
  const publicUrl = urlData?.publicUrl;
  if (!publicUrl) {
    await supabase.storage.from(AVATAR_BUCKET).remove([path]).catch(() => undefined);
    throw new Error("Could not resolve uploaded photo URL.");
  }

  const rpc = await supabase.rpc("update_my_profile", {
    p_avatar_url: publicUrl,
    p_avatar_path: path,
  });
  if (rpc.error || !rpc.data || (rpc.data as { ok?: boolean }).ok !== true) {
    // Cleanup newly uploaded file so no orphaned blob stays in storage.
    await supabase.storage.from(AVATAR_BUCKET).remove([path]).catch(() => undefined);
    throw new Error("Photo uploaded, but saving it to your profile failed. Please try again.");
  }
  const res = rpc.data as { old_avatar_path?: string | null; profile?: Record<string, unknown> };
  if (res.old_avatar_path && res.old_avatar_path.startsWith(`${uid}/`) && res.old_avatar_path !== path) {
    await supabase.storage.from(AVATAR_BUCKET).remove([res.old_avatar_path]).catch(() => undefined);
  }
  return normalizeProfileRow(uid, res.profile);
}

export async function removeMyAvatar(uid: string): Promise<UserProfileRecord> {
  const apiRes = await apiFetch("/avatar", { method: "DELETE" });
  if (apiRes && apiRes.ok) {
    const body = (await apiRes.json().catch(() => null)) as { profile?: Record<string, unknown> } | null;
    if (body?.profile) return normalizeProfileRow(uid, body.profile);
  }

  const rpc = await supabase.rpc("update_my_profile", { p_clear_avatar: true });
  if (rpc.error || !rpc.data || (rpc.data as { ok?: boolean }).ok !== true) {
    throw new Error("Could not remove profile photo. Please try again.");
  }
  const res = rpc.data as { old_avatar_path?: string | null; profile?: Record<string, unknown> };
  if (res.old_avatar_path && res.old_avatar_path.startsWith(`${uid}/`)) {
    await supabase.storage.from(AVATAR_BUCKET).remove([res.old_avatar_path]).catch(() => undefined);
  }
  return normalizeProfileRow(uid, res.profile);
}

export function useUserProfile(uid: string | null) {
  return useQuery({
    queryKey: profileKeys(uid),
    enabled: !!uid,
    staleTime: 5 * 60_000,
    queryFn: () => fetchMyProfile(uid!),
  });
}
