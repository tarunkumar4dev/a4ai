// src/components/checker/Medal.tsx
// A gold / silver / bronze medal for the leaderboard, drawn as SVG (not an emoji: emoji look different on every
// phone). The drawing itself is in medalSvg.ts, shared with the shareable picture. The shine band (.ck-medal-shine) is
// moved across the disc by checker.css when the card is hovered or focused.

import { useId, useMemo } from "react";
import { medalAspect, medalMarkup, medalViewBox } from "./medalSvg";
import type { Place } from "./leaderboardRanks";

export default function Medal({ place, size = 56, compact = false, className }: {
  place: Place;
  /** width in px (the ribbon makes the full medal 1.25× as tall) */
  size?: number;
  /** only the disc, for list rows */
  compact?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const markup = useMemo(() => ({ __html: medalMarkup(place, uid, compact) }), [place, uid, compact]);
  return (
    <svg
      viewBox={medalViewBox(compact)}
      width={size} height={Math.round(size * medalAspect(compact))}
      aria-hidden="true" focusable="false" className={className}
      dangerouslySetInnerHTML={markup}
    />
  );
}
