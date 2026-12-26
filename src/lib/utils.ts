import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// tailwind-merge only knows Tailwind's own scale: without this it reads the design-token sizes (text-ds-sm) as a
// text COLOUR and drops them when a colour class follows (text-ds-sm text-ink → text-ink). Same for the token
// radii / shadows. Tokens: src/styles/tokens.css, tailwind.config.ts.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["ds-xs", "ds-sm", "ds-base", "ds-md", "ds-lg", "ds-xl", "ds-2xl", "ds-3xl", "ds-4xl"] }],
      rounded: [{ rounded: ["ds-sm", "ds-md", "ds-lg", "ds-full"] }],
      shadow: [{ shadow: ["ds-sm", "ds-md", "ds-lg"] }],
      tracking: [{ tracking: ["ds-tight"] }],
      "bg-image": [{ bg: ["brand-hero"] }], // the Home hero gradient, not a background colour
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
