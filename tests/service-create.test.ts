import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bridge = vi.hoisted(() => ({
  bridgeCreate: vi.fn(),
  bridgeKill: vi.fn(async () => {}),
  resolveMode: vi.fn(() => "live" as const),
}));

vi.mock("../src/lib/sandbox/bridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/sandbox/bridge")>()),
  ...bridge,
}));

import { createSandbox, listSandboxes } from "../src/lib/sandbox/service";
import { resetRegistryCache } from "../src/lib/sandbox/registry";

let dir: string;
let seq = 0;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "shore-create-test-"));
  process.env.SHORE_DATA_DIR = dir;
  process.env.SHORE_MAX_SANDBOXES = "2";
  resetRegistryCache();
  vi.clearAllMocks();
  bridge.bridgeCreate.mockImplementation(async (input: { ownerId: string }) => {
    await new Promise((r) => setTimeout(r, 20));
    return {
      id: `live-${++seq}`,
      image: "python:3.12",
      flavor: "cpu-basic",
      mode: "live",
      createdAt: new Date().toISOString(),
      ownerId: input.ownerId,
    };
  });
});

afterEach(() => {
  delete process.env.SHORE_MAX_SANDBOXES;
  resetRegistryCache();
  rmSync(dir, { recursive: true, force: true });
});

describe("createSandbox", () => {
  it("enforces the per-user cap under concurrent requests", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => createSandbox("user:a")),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(2);
    expect(failed).toHaveLength(3);
    for (const f of failed) {
      expect((f as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
    }
    expect(bridge.bridgeCreate).toHaveBeenCalledTimes(2);
    expect(await listSandboxes("user:a")).toHaveLength(2);
  });

  it("releases the slot when creation fails", async () => {
    bridge.bridgeCreate.mockRejectedValueOnce(new Error("hub down"));
    await expect(createSandbox("user:a")).rejects.toThrow("hub down");
    await createSandbox("user:a");
    await createSandbox("user:a");
    expect(await listSandboxes("user:a")).toHaveLength(2);
  });

  it("kills a live sandbox that could not be registered", async () => {
    // A file where the data directory should be makes persisting fail.
    rmSync(dir, { recursive: true, force: true });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(dir, "not a directory");
    await expect(createSandbox("user:a")).rejects.toThrow();
    expect(bridge.bridgeKill).toHaveBeenCalledTimes(1);
    rmSync(dir, { force: true });
  });

  it("validates image and flavor before reserving a slot", async () => {
    await expect(createSandbox("user:a", { image: "bad" })).rejects.toMatchObject({
      status: 400,
    });
    expect(bridge.bridgeCreate).not.toHaveBeenCalled();
  });
});
