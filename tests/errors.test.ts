import { describe, expect, it, vi } from "vitest";
import { readJson, routeError } from "../src/lib/api";
import { badRequest, notFound, ShoreError, upstream } from "../src/lib/errors";
import {
  createSandbox,
  requireOwnedSandbox,
  runCodeInSandbox,
} from "../src/lib/sandbox/service";
import {
  createMockSandbox,
  killMockSandbox,
  listMockFiles,
  readMockFile,
  writeMockFile,
} from "../src/lib/sandbox/store";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

function jsonRequest(body: string): Request {
  return new Request("http://localhost/api/x", { method: "POST", body });
}

describe("routeError", () => {
  it("maps ShoreError to its status and code", async () => {
    const res = routeError(notFound("nope"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "nope", code: "not_found" });
  });

  it("hides unexpected errors behind a generic 500", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = routeError(new Error("secret path /etc/passwd"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
    spy.mockRestore();
  });
});

describe("upstream", () => {
  it("drops tracebacks from client-visible messages", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = upstream("boom\nTraceback (most recent call last):\n  ...");
    expect(err).toBeInstanceOf(ShoreError);
    expect(err.status).toBe(502);
    expect(err.message).toBe("boom");
    spy.mockRestore();
  });
});

describe("readJson", () => {
  it("parses objects", async () => {
    expect(await readJson(jsonRequest('{"a":1}'))).toEqual({ a: 1 });
  });

  it("rejects malformed or non-object bodies with 400", async () => {
    await expect(readJson(jsonRequest("{nope"))).rejects.toMatchObject({
      status: 400,
    });
    await expect(readJson(jsonRequest("[1]"))).rejects.toMatchObject({
      status: 400,
    });
    await expect(readJson(jsonRequest("null"))).rejects.toMatchObject({
      status: 400,
    });
  });

  it("returns {} for an empty optional body", async () => {
    expect(await readJson(jsonRequest(""), { optional: true })).toEqual({});
  });
});

describe("service error statuses", () => {
  it("returns 404 for an unknown sandbox", async () => {
    await expect(
      requireOwnedSandbox("user:nobody", "mock-missing"),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
  });

  it("returns 400 for disallowed images and flavors", async () => {
    await expect(
      createSandbox("user:errors", { image: "evil:latest" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createSandbox("user:errors", { flavor: "h100-huge" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects unsupported languages before touching the sandbox", async () => {
    await expect(
      runCodeInSandbox("user:errors", "mock-x", "ruby" as "python", "puts 1"),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("mock store errors", () => {
  it("maps missing files to 404 and escapes to 400", () => {
    const box = createMockSandbox({
      image: "python:3.12",
      flavor: "cpu-basic",
      ownerId: "user:errors",
    });
    expect(() => readMockFile(box.id, "absent.txt")).toThrowError(
      expect.objectContaining({ status: 404 }),
    );
    expect(() => readMockFile(box.id, "../etc/passwd")).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    writeMockFile(box.id, "note.txt", "hi");
    expect(() => readMockFile(box.id, ".")).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    expect(() => listMockFiles(box.id, "note.txt")).toThrowError(
      expect.objectContaining({ status: 400 }),
    );
    killMockSandbox(box.id);
    expect(badRequest("x").status).toBe(400);
  });

  it("removes a mock workspace even after the in-memory map is cold", () => {
    const box = createMockSandbox({
      image: "python:3.12",
      flavor: "cpu-basic",
      ownerId: "user:errors",
    });
    const root = join(tmpdir(), "shore-mock", box.id);
    expect(existsSync(root)).toBe(true);
    const store = globalThis as typeof globalThis & {
      __shoreMocks?: Map<string, unknown>;
    };
    store.__shoreMocks = new Map();
    expect(killMockSandbox(box.id)).toBe(true);
    expect(existsSync(root)).toBe(false);
  });
});

describe("create input checks", () => {
  it("rejects idle timeouts that are not bounded integers", async () => {
    await expect(
      createSandbox("user:errors", { idleTimeout: 0 }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createSandbox("user:errors", { idleTimeout: "nope" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createSandbox("user:errors", { idleTimeout: 90_000 }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects oversized or non-string run code", async () => {
    await expect(
      runCodeInSandbox("user:errors", "mock-x", "python", 12 as unknown as string),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      runCodeInSandbox("user:errors", "mock-x", "python", "x".repeat(200_001)),
    ).rejects.toMatchObject({ status: 413 });
  });
});
