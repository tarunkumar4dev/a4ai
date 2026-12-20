import { signedUrls } from "./copyCheckerApi";

/** Reuse the open copy's signed URLs. Sign the remaining pages in one request. */
export async function pageUrls(paths: string[], known: Record<string, string>): Promise<string[]> {
  const missing = paths.filter(path => !known[path]);
  const fresh = missing.length ? await signedUrls(missing) : {};
  return paths.map(path => {
    const url = known[path] || fresh[path];
    if (!url) throw new Error("No page images to mark. Reopen the copy and retry.");
    return url;
  });
}

export function loadImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", fail);
      img.onload = img.onerror = null;
    };
    const fail = () => {
      cleanup();
      img.removeAttribute("src");
      reject(new Error("Couldn't load a page of this copy. Check your connection and retry."));
    };
    const timer = setTimeout(fail, 30_000);
    signal?.addEventListener("abort", fail, { once: true });
    img.crossOrigin = "anonymous";
    img.onload = () => { cleanup(); resolve(img); };
    img.onerror = fail;
    img.src = url;
  });
}

// Keep a small window ahead of the pen. A slow page must not let the rest of a
// 30-page scan pile up decoded in memory, or change the order of the annotations.
export async function renderInOrder(
  urls: string[], render: (image: HTMLImageElement, index: number) => void, signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const pending = new AbortController();
  const cancel = () => pending.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  // Observe failures immediately, including a later page that fails before its turn.
  const start = (url: string) => loadImage(url, pending.signal).catch((error: Error) => error);
  const windowSize = 3;
  try {
    const queue = urls.slice(0, windowSize).map(start);
    for (let i = 0; i < urls.length; i++) {
      const image = await queue.shift()!;
      signal?.throwIfAborted();
      if (image instanceof Error) throw image;
      if (i + windowSize < urls.length) queue.push(start(urls[i + windowSize]));
      render(image, i);
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
  }
}
