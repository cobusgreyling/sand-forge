import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  countOwned,
  listOwned,
  reserveSlot,
  resetRegistryCache,
  saveSandbox,
} from "../src/lib/sandbox/registry";
import type { ShoreSandbox } from "../src/lib/sandbox/types";

let dir: string;

function box(id: string, ownerId = "user:a", createdAt = new Date().toISOString()): ShoreSandbox {
  return {
    id,
    image: "python:3.12",
    flavor: "cpu-basic",
    mode: "mock",
    createdAt,
    ownerId,
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "shore-registry-test-"));
  process.env.SHORE_DATA_DIR = dir;
  process.env.SHORE_MAX_SANDBOXES = "2";
  resetRegistryCache();
});

afterEach(() => {
  delete process.env.SHORE_MAX_SANDBOXES;
  resetRegistryCache();
  rmSync(dir, { recursive: true, force: true });
});

describe("persistence", () => {
  it("round-trips through disk and leaves no temp files", () => {
    saveSandbox(box("mock-1"));
    expect(readdirSync(dir)).toEqual(["sandboxes.json"]);

    resetRegistryCache();
    expect(listOwned("user:a").map((b) => b.id)).toEqual(["mock-1"]);
  });

  it("quarantines a corrupt file instead of silently discarding it", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    writeFileSync(join(dir, "sandboxes.json"), "{ not json");

    expect(listOwned("user:a")).toEqual([]);
    const files = readdirSync(dir);
    const backup = files.find((f) => f.includes(".corrupt-"));
    expect(backup).toBeDefined();
    expect(readFileSync(join(dir, backup!), "utf8")).toBe("{ not json");
    expect(existsSync(join(dir, "sandboxes.json"))).toBe(false);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("skips malformed entries but keeps valid ones", () => {
    writeFileSync(
      join(dir, "sandboxes.json"),
      JSON.stringify({ sandboxes: [box("mock-ok"), { id: "no-owner" }, null] }),
    );
    expect(listOwned("user:a").map((b) => b.id)).toEqual(["mock-ok"]);
  });

  it("lists newest first", () => {
    saveSandbox(box("mock-old", "user:a", "2020-01-01T00:00:00.000Z"));
    saveSandbox(box("mock-new", "user:a", "2025-01-01T00:00:00.000Z"));
    expect(listOwned("user:a").map((b) => b.id)).toEqual(["mock-new", "mock-old"]);
  });
});

describe("reserveSlot", () => {
  it("counts in-flight creates toward the cap", () => {
    const r1 = reserveSlot("user:a");
    const r2 = reserveSlot("user:a");
    expect(() => reserveSlot("user:a")).toThrowError(
      expect.objectContaining({ status: 409, code: "limit_reached" }),
    );
    r1();
    const r3 = reserveSlot("user:a");
    r2();
    r3();
  });

  it("counts saved sandboxes and is per owner", () => {
    saveSandbox(box("mock-1"));
    saveSandbox(box("mock-2"));
    expect(countOwned("user:a")).toBe(2);
    expect(() => reserveSlot("user:a")).toThrow();
    expect(() => reserveSlot("user:b")()).not.toThrow();
  });

  it("release is idempotent", () => {
    const r1 = reserveSlot("user:a");
    r1();
    r1();
    const r2 = reserveSlot("user:a");
    const r3 = reserveSlot("user:a");
    expect(() => reserveSlot("user:a")).toThrow();
    r2();
    r3();
  });
});
