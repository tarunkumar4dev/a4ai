import katex from "katex";

// Text shown as-is (KaTeX failed, or plain text): always escaped, never parsed as HTML.
export const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escText = (s: string) => escHtml(s).replace(/\n/g, "<br/>");

function renderKatexSafe(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      throwOnError: false,
      displayMode,
      trust: false,
      strict: false,
    });
  } catch {
    return escHtml(latex);
  }
}

function findUnescaped(text: string, needle: string, from: number, stopOnNewline = false): number {
  for (let idx = from; idx < text.length; idx++) {
    if (stopOnNewline && text[idx] === "\n") return -1;
    if (text[idx] === "\\") {
      idx += 1;
      continue;
    }
    if (text.startsWith(needle, idx)) return idx;
  }
  return -1;
}

export function renderMathToHtml(text: string): string {
  if (!text) return "";
  let out = "";
  let plainStart = 0;
  let i = 0;

  while (i < text.length) {
    if (text[i] === "\\" && text[i + 1] === "$") {
      out += escText(text.slice(plainStart, i)) + "$";
      i += 2;
      plainStart = i;
      continue;
    }

    if (text[i] === "\\" && text[i + 1] === "[") {
      const end = text.indexOf("\\]", i + 2);
      if (end !== -1) {
        out += escText(text.slice(plainStart, i));
        out += renderKatexSafe(text.slice(i + 2, end).trim(), true);
        i = end + 2;
        plainStart = i;
        continue;
      }
    }

    if (text[i] === "\\" && text[i + 1] === "(") {
      const end = text.indexOf("\\)", i + 2);
      if (end !== -1) {
        out += escText(text.slice(plainStart, i));
        out += renderKatexSafe(text.slice(i + 2, end).trim(), false);
        i = end + 2;
        plainStart = i;
        continue;
      }
    }

    if (text[i] === "$" && text[i + 1] === "$") {
      const end = findUnescaped(text, "$$", i + 2, false);
      if (end !== -1 && end > i + 2) {
        out += escText(text.slice(plainStart, i));
        out += renderKatexSafe(text.slice(i + 2, end).trim(), true);
        i = end + 2;
        plainStart = i;
        continue;
      }
    }

    if (text[i] === "$") {
      const end = findUnescaped(text, "$", i + 1, true);
      if (end !== -1 && end > i + 1) {
        out += escText(text.slice(plainStart, i));
        out += renderKatexSafe(text.slice(i + 1, end), false);
        i = end + 1;
        plainStart = i;
        continue;
      }
    }

    i += 1;
  }

  if (plainStart < text.length) {
    out += escText(text.slice(plainStart));
  }
  return out;
}
