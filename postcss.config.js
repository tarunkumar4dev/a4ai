import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

// Turns every `font-size: Npx` in the CSS (Tailwind `text-[13px]` utilities, src/*.css) into rem,
// so the user's text-size preference (html[data-font-size], see src/index.css) scales all text.
// 16px = 1rem, so the default "Medium" size renders exactly as before.
const pxFontSizeToRem = () => ({
  postcssPlugin: "px-font-size-to-rem",
  Declaration: {
    "font-size": (decl) => {
      if (!decl.value.includes("px")) return;
      decl.value = decl.value.replace(/(-?\d*\.?\d+)px\b/g, (_, n) => `${parseFloat((Number(n) / 16).toFixed(5))}rem`);
    },
  },
});
pxFontSizeToRem.postcss = true;

export default {
  plugins: [tailwindcss(), pxFontSizeToRem(), autoprefixer()],
};
