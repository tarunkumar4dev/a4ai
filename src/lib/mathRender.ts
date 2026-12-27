import katex from "katex";

// Text shown as-is (KaTeX failed, or plain text): always escaped, never parsed as HTML.
export const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escText = (s: string) => escHtml(s).replace(/\n/g, "<br/>");

// `source` is the text including its delimiters. If KaTeX rejects the formula (or the
// command needs trust), the source is shown as inert text and later formulas still render.
function renderKatexSafe(latex: string, displayMode: boolean, source: string): string {
  try {
    return katex.renderToString(latex, {
      throwOnError: true,
      displayMode,
      trust: false,
      strict: false,
    });
  } catch {
    return escText(source);
  }
}

// A single "$" closes inline math only if it is not a price: "$5 and $10" stays text.
// Closes when not preceded by a space and not followed by a digit, or when followed by
// a space, punctuation or the end of the text.
function closesInlineMath(text: string, end: number): boolean {
  const after = text[end + 1];
  if (after === undefined || /[\s.,;:!?)]/.test(after)) return true;
  return !/\s/.test(text[end - 1]) && !/\d/.test(after);
}

// First unescaped "$" after `from`; gives up at a newline or at a \( \[ opener.
function findInlineClose(text: string, from: number): number {
  for (let idx = from; idx < text.length; idx++) {
    if (text[idx] === "\n") return -1;
    if (text[idx] === "\\") {
      if (text[idx + 1] === "(" || text[idx + 1] === "[") return -1;
      idx += 1;
      continue;
    }
    if (text[idx] === "$") return idx;
  }
  return -1;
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
        out += renderKatexSafe(text.slice(i + 2, end).trim(), true, text.slice(i, end + 2));
        i = end + 2;
        plainStart = i;
        continue;
      }
    }

    if (text[i] === "\\" && text[i + 1] === "(") {
      const end = text.indexOf("\\)", i + 2);
      if (end !== -1) {
        out += escText(text.slice(plainStart, i));
        out += renderKatexSafe(text.slice(i + 2, end).trim(), false, text.slice(i, end + 2));
        i = end + 2;
        plainStart = i;
        continue;
      }
    }

    if (text[i] === "$" && text[i + 1] === "$") {
      const end = findUnescaped(text, "$$", i + 2, false);
      if (end !== -1 && end > i + 2) {
        out += escText(text.slice(plainStart, i));
        out += renderKatexSafe(text.slice(i + 2, end).trim(), true, text.slice(i, end + 2));
        i = end + 2;
        plainStart = i;
        continue;
      }
    }

    if (text[i] === "$") {
      const end = findInlineClose(text, i + 1);
      if (end !== -1 && end > i + 1 && closesInlineMath(text, end)) {
        out += escText(text.slice(plainStart, i));
        out += renderKatexSafe(text.slice(i + 1, end), false, text.slice(i, end + 1));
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
