import { describe, expect, it } from "vitest";
import { isNewBuild } from "./newVersion";

const html = (file: string) => `<script type="module" crossorigin src="${file}"></script>`;

describe("isNewBuild", () => {
  it("is false for the build that is running", () => {
    expect(isNewBuild(html("/assets/index-abc.js"), "/assets/index-abc.js")).toBe(false);
  });
  it("is true after a deploy", () => {
    expect(isNewBuild(html("/assets/index-def.js"), "/assets/index-abc.js")).toBe(true);
  });
  it("ignores an error page", () => {
    expect(isNewBuild("<h1>502 Bad Gateway</h1>", "/assets/index-abc.js")).toBe(false);
  });
});
