import { useId } from "react";
import { cn } from "@/lib/utils";

export type GoldCoinSize = "xs" | "sm" | "md" | "lg";

const SIZE_PX: Record<GoldCoinSize, number> = {
  xs: 14,
  sm: 18,
  md: 24,
  lg: 40,
};

interface GoldCoinProps {
  size?: GoldCoinSize;
  className?: string;
  animate?: boolean;
  label?: string;
}

/**
 * Original metallic a4ai Gold Coin SVG emblem with specular highlight,
 * milled bevel edge, recessed inner medallion, and engraved star crest.
 */
export function GoldCoin({
  size = "sm",
  className,
  animate = false,
  label,
}: GoldCoinProps) {
  const uid = useId().replace(/:/g, "");
  const px = SIZE_PX[size];

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        "inline-block shrink-0 select-none align-middle",
        animate && "animate-bounce",
        className,
      )}
    >
      <defs>
        <linearGradient id={`rim-${uid}`} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="35%" stopColor="#F59E0B" />
          <stop offset="70%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#92400E" />
        </linearGradient>
        <linearGradient id={`face-${uid}`} x1="6" y1="5" x2="26" y2="27" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF9C3" />
          <stop offset="28%" stopColor="#FACC15" />
          <stop offset="68%" stopColor="#EAB308" />
          <stop offset="100%" stopColor="#B45309" />
        </linearGradient>
        <linearGradient id={`well-${uid}`} x1="8" y1="8" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#B45309" />
          <stop offset="50%" stopColor="#CA8A04" />
          <stop offset="100%" stopColor="#FDE047" />
        </linearGradient>
      </defs>

      {/* Subtle drop shadow rim */}
      <circle cx="16" cy="17" r="14" fill="#78350F" opacity="0.28" />
      {/* Outer beveled gold coin body */}
      <circle cx="16" cy="16" r="14.25" fill={`url(#face-${uid})`} stroke={`url(#rim-${uid})`} strokeWidth="1.5" />
      {/* Engraved milled dashed ring */}
      <circle
        cx="16"
        cy="16"
        r="11.6"
        stroke="#FEF08A"
        strokeWidth="0.9"
        strokeDasharray="1.8 1.6"
        opacity="0.72"
      />
      {/* Recessed inner medallion */}
      <circle
        cx="16"
        cy="16"
        r="9.4"
        fill={`url(#well-${uid})`}
        stroke="#FEF3C7"
        strokeWidth="0.7"
        strokeOpacity="0.55"
      />
      {/* Central faceted 4-point star emblem */}
      <path
        d="M16 9.1L17.95 14.05L22.9 16L17.95 17.95L16 22.9L14.05 17.95L9.1 16L14.05 14.05L16 9.1Z"
        fill="#FFFBEB"
        stroke="#92400E"
        strokeWidth="0.65"
        strokeLinejoin="round"
      />
      {/* Top-left metallic specular gleam */}
      <path
        d="M8.4 9.6C10.4 7.4 13.1 6.2 16 6.2C17.4 6.2 18.7 6.5 19.9 7"
        stroke="#FFFFFF"
        strokeWidth="1.35"
        strokeLinecap="round"
        opacity="0.72"
      />
    </svg>
  );
}

interface CoinStatPillProps {
  coins: number;
  suffix?: string;
  size?: "sm" | "md";
  className?: string;
}

export function CoinStatPill({
  coins,
  suffix = "coins",
  size = "sm",
  className,
}: CoinStatPillProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-[#FCD34D] bg-[#FEFCE8] font-semibold tabular-nums text-[#854D0E]",
        size === "sm" ? "px-2.5 py-0.5 text-xs" : "px-3 py-1 text-sm",
        className,
      )}
    >
      <GoldCoin size={size === "sm" ? "xs" : "sm"} />
      <span>{coins.toLocaleString("en-IN")}</span>
      {suffix ? <span className="font-medium text-[#A16207]">{suffix}</span> : null}
    </span>
  );
}
