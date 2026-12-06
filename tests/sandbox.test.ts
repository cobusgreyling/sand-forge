import { describe, expect, it } from "vitest";
import {
  createMockSandbox,
  killMockSandbox,
  listMockFiles,
  runMockScript,
  writeMockFile,
  readMockFile,
} from "../src/lib/sandbox/store";
import {
  countOwned,
  listOwned,
  removeSandbox,
  saveSandbox,
} from "../src/lib/sandbox/registry";
import { ALLOWED_IMAGES, ALLOWED_FLAVORS } from "../src/lib/sandbox/types";

describe("mock sandbox", () => {
  it("simulates the hello snippet", async () => {
    const box = createMockSandbox({
      image: "python:3.12",
      flavor: "cpu-basic",
      ownerId: "user:test",
    });
    const result = await runMockScript(
      box.id,
      "python",
      "main.py",
      'print("Shore online")\nprint(40 + 2)\n',
    );
    expect(result.exit_code).toBe(0);
    expect(result.stdout).toContain("42");
    killMockSandbox(box.id);
  });

  it("writes and lists files without path escape", () => {
    const box = createMockSandbox({
      image: "python:3.12",
      flavor: "cpu-basic",
      ownerId: "user:test",
    });
    writeMockFile(box.id, "note.txt", "hi");
    expect(readMockFile(box.id, "note.txt")).toBe("hi");
    const entries = listMockFiles(box.id, ".");
    expect(entries.some((e) => e.name === "note.txt")).toBe(true);
    expect(() => writeMockFile(box.id, "../x", "no")).toThrow();
    killMockSandbox(box.id);
  });
});

describe("registry ownership", () => {
  it("scopes sandboxes to owner", () => {
    const box = createMockSandbox({
      image: "python:3.12",
      flavor: "cpu-basic",
      ownerId: "user:a",
    });
    saveSandbox(box);
    expect(countOwned("user:a")).toBeGreaterThan(0);
    expect(listOwned("user:b")).toEqual([]);
    expect(removeSandbox("user:b", box.id)).toBe(false);
    expect(removeSandbox("user:a", box.id)).toBe(true);
    killMockSandbox(box.id);
  });
});

describe("allowlists", () => {
  it("exports images and flavors", () => {
    expect(ALLOWED_IMAGES).toContain("python:3.12");
    expect(ALLOWED_FLAVORS).toContain("cpu-basic");
  });
});
