// Consistent reusable avatar component with graceful initials fallback on missing/broken image.
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export function getAvatarInitials(name?: string | null, email?: string | null): string {
  const clean = (name || "").trim();
  if (clean) {
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return parts[0][0].toUpperCase();
  }
  return (email?.[0] || "?").toUpperCase();
}

export function UserAvatar({
  src,
  name,
  email,
  alt,
  className,
  fallbackClassName,
}: {
  src?: string | null;
  name?: string | null;
  email?: string | null;
  alt?: string;
  className?: string;
  fallbackClassName?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt || name || "User avatar"}
        onError={() => setFailed(true)}
        className={cn("h-9 w-9 shrink-0 rounded-full object-cover", className)}
      />
    );
  }

  return (
    <span
      aria-hidden={!alt}
      className={cn(
        "grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#14243A] font-halenoir text-[13px] font-bold text-white",
        className,
        fallbackClassName,
      )}
    >
      {getAvatarInitials(name, email)}
    </span>
  );
}
