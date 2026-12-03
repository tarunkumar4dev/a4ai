// The file the teacher picks must survive a re-render of the page that happens while the OS dialog is open.
// (Regression: FilePicker used to be declared inside NewCheckSession, so every re-render of the page replaced the
// hidden <input type=file>; the change event of the old, detached input never reached React and the list stayed empty.)
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import FilePicker from "./FilePicker";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let bump: () => void = () => {};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function pdf(name: string) {
  return new File(["%PDF-1.4"], name, { type: "application/pdf" });
}

function choose(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("FilePicker", () => {
  it("shows the chosen file even if the page re-rendered while the dialog was open", () => {
    function Page() {
      const [files, setFiles] = useState<File[]>([]);
      const [, setTick] = useState(0);
      bump = () => setTick(t => t + 1);
      return React.createElement(FilePicker, { label: "Question paper", files, setFiles, maxFiles: 30 });
    }
    act(() => root.render(React.createElement(Page)));

    const gallery = host.querySelectorAll<HTMLInputElement>('input[type="file"]')[1];   // the Gallery / PDF input
    act(() => bump());                                  // focus-time provider update after the dialog closes
    expect(gallery.isConnected).toBe(true);             // same input, not a replacement
    act(() => choose(gallery, [pdf("unit-test-2.pdf")]));

    expect(host.textContent).toContain("1. unit-test-2.pdf");
  });

  it("control: a picker declared inside the page loses the file (why FilePicker lives at module level)", () => {
    function Page() {
      const [files, setFiles] = useState<File[]>([]);
      const [, setTick] = useState(0);
      bump = () => setTick(t => t + 1);
      const Inline = () => React.createElement(FilePicker, { label: "Question paper", files, setFiles, maxFiles: 30 });
      return React.createElement(Inline);
    }
    act(() => root.render(React.createElement(Page)));

    const gallery = host.querySelectorAll<HTMLInputElement>('input[type="file"]')[1];
    act(() => bump());
    expect(gallery.isConnected).toBe(false);            // the old input was thrown away
    act(() => choose(gallery, [pdf("unit-test-2.pdf")]));

    expect(host.textContent).not.toContain("unit-test-2.pdf");
  });

  it("keeps at most maxFiles pages", () => {
    function Page() {
      const [files, setFiles] = useState<File[]>([]);
      return React.createElement(FilePicker, { label: "Answer key", files, setFiles, maxFiles: 2, optional: true });
    }
    act(() => root.render(React.createElement(Page)));
    const gallery = host.querySelectorAll<HTMLInputElement>('input[type="file"]')[1];
    act(() => choose(gallery, [pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf")]));
    expect(host.textContent).toContain("2. b.pdf");
    expect(host.textContent).not.toContain("c.pdf");
  });
});
