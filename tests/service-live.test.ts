import { beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({
  bridgeConnect: vi.fn(async () => {}),
  bridgeCreate: vi.fn(),
  bridgeKill: vi.fn(async () => {}),
  bridgeLs: vi.fn(async () => []),
  bridgeRead: vi.fn(async () => ""),
  bridgeRunArgv: vi.fn(async () => ({ exit_code: 0, stdout: "ok", stderr: "" })),
  bridgeRunArgvStream: vi.fn(),
  bridgeStatus: vi.fn(),
  bridgeWrite: vi.fn(async () => {}),
  resolveMode: vi.fn(() => "live" as const),
}));

const boxes = vi.hoisted(() => new Map<string, unknown>());

vi.mock("../src/lib/sandbox/bridge", () => bridge);
vi.mock("../src/lib/sandbox/registry", () => ({
  reserveSlot: () => () => {},
  getOwned: (_owner: string, id: string) => boxes.get(id),
  listOwned: () => [...boxes.values()],
  maxSandboxes: () => 3,
  removeSandbox: (_owner: string, id: string) => boxes.delete(id),
  saveSandbox: (box: { id: string }) => boxes.set(box.id, box),
}));

import {
  killSandbox,
  runCodeInSandbox,
  streamCodeInSandbox,
} from "../src/lib/sandbox/service";

let seq = 0;
function liveBox(): string {
  const id = `live-${++seq}`;
  boxes.set(id, {
    id,
    image: "python:3.12",
    flavor: "cpu-basic",
    mode: "live",
    createdAt: new Date().toISOString(),
    ownerId: "user:a",
  });
  return id;
}

const mkdirCalls = () =>
  bridge.bridgeRunArgv.mock.calls.filter(
    (call) => (call as unknown[])[1]?.toString() === "mkdir,-p,/app",
  ).length;

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.SHORE_CONNECT_TTL_MS;
});

describe("live run path", () => {
  it("reconnects and creates /app only once across repeated runs", async () => {
    const id = liveBox();
    await runCodeInSandbox("user:a", id, "python", "print(1)");
    await runCodeInSandbox("user:a", id, "python", "print(2)");
    await runCodeInSandbox("user:a", id, "bash", "echo 3");

    expect(bridge.bridgeConnect).toHaveBeenCalledTimes(1);
    expect(mkdirCalls()).toBe(1);
    expect(bridge.bridgeWrite).toHaveBeenCalledTimes(3);
    expect(bridge.bridgeRunArgv).toHaveBeenLastCalledWith(id, [
      "bash",
      "/app/run.sh",
    ]);
  });

  it("re-checks the connection once the TTL has expired", async () => {
    process.env.SHORE_CONNECT_TTL_MS = "0";
    const id = liveBox();
    await runCodeInSandbox("user:a", id, "python", "1");
    await runCodeInSandbox("user:a", id, "python", "2");
    expect(bridge.bridgeConnect).toHaveBeenCalledTimes(2);
  });

  it("does not cache a failed reconnect", async () => {
    const id = liveBox();
    bridge.bridgeConnect.mockRejectedValueOnce(new Error("down"));
    await runCodeInSandbox("user:a", id, "python", "1");
    await runCodeInSandbox("user:a", id, "python", "2");
    expect(bridge.bridgeConnect).toHaveBeenCalledTimes(2);
  });

  it("re-creates /app if staging the script fails", async () => {
    const id = liveBox();
    await runCodeInSandbox("user:a", id, "python", "1");
    bridge.bridgeWrite.mockRejectedValueOnce(new Error("gone"));
    await expect(runCodeInSandbox("user:a", id, "python", "2")).rejects.toThrow();
    await runCodeInSandbox("user:a", id, "python", "3");
    expect(mkdirCalls()).toBe(2);
  });

  it("forgets caches when a sandbox is killed", async () => {
    const id = liveBox();
    await runCodeInSandbox("user:a", id, "python", "1");
    await killSandbox("user:a", id);
    expect(bridge.bridgeKill).toHaveBeenCalledWith(id);
    boxes.set(id, { id, mode: "live", ownerId: "user:a" });
    await runCodeInSandbox("user:a", id, "python", "2");
    expect(bridge.bridgeConnect).toHaveBeenCalledTimes(2);
    expect(mkdirCalls()).toBe(2);
  });

  it("uses the same staging for streaming runs", async () => {
    const id = liveBox();
    bridge.bridgeRunArgvStream.mockImplementation(async function* () {
      yield { event: "stdout", data: "hi" };
      yield { event: "done", result: { exit_code: 0, stdout: "hi", stderr: "" } };
    });
    const events = [];
    for await (const ev of streamCodeInSandbox("user:a", id, "python", "print()")) {
      events.push(ev);
    }
    expect(events.map((e) => e.event)).toEqual(["stdout", "done"]);
    expect(events.every((e) => e.path === "/app/main.py")).toBe(true);
    expect(mkdirCalls()).toBe(1);
  });
});

describe("filename validation", () => {
  it.each(["..", ".", "a/b", "x y", ""])("rejects %j", async (name) => {
    const id = liveBox();
    await expect(
      runCodeInSandbox("user:a", id, "python", "1", name),
    ).rejects.toMatchObject({ status: 400 });
    expect(bridge.bridgeWrite).not.toHaveBeenCalled();
  });
});
