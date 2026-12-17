import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callBridge, callBridgeStream } from "../src/lib/sandbox/bridge";

let dir: string;

function fakeBridge(body: string): void {
  const script = join(dir, "bridge.js");
  writeFileSync(script, body);
  process.env.SHORE_PYTHON = process.execPath;
  process.env.SHORE_BRIDGE_PATH = script;
}

async function collect(gen: AsyncGenerator<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const item of gen) out.push(item);
  return out;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "shore-bridge-test-"));
});

afterEach(() => {
  delete process.env.SHORE_PYTHON;
  delete process.env.SHORE_BRIDGE_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("callBridge", () => {
  it("returns the last JSON line of stdout", async () => {
    fakeBridge(`console.log("noise"); console.log(JSON.stringify({ok:true,n:1}));`);
    expect(await callBridge({ op: "x" })).toEqual({ ok: true, n: 1 });
  });

  it("surfaces stderr when the bridge prints nothing", async () => {
    fakeBridge(`console.error("kaboom"); process.exit(1);`);
    await expect(callBridge({ op: "x" })).rejects.toMatchObject({
      status: 502,
      message: "kaboom",
    });
  });

  it("rejects invalid JSON", async () => {
    fakeBridge(`console.log("not json");`);
    await expect(callBridge({ op: "x" })).rejects.toThrow(/invalid JSON/);
  });

  it("times out and kills a hung bridge", async () => {
    fakeBridge(`setInterval(() => {}, 1000);`);
    await expect(callBridge({ op: "x" }, 200)).rejects.toThrow(/timed out/);
  });

  it("reports a missing interpreter as an upstream error", async () => {
    process.env.SHORE_PYTHON = join(dir, "no-such-python");
    await expect(callBridge({ op: "x" })).rejects.toMatchObject({ status: 502 });
  });
});

describe("callBridgeStream", () => {
  it("yields events and stops at done", async () => {
    fakeBridge(`
      const out = (o) => console.log(JSON.stringify(o));
      out({event:"stdout",data:"a"});
      out({event:"stderr",data:"b"});
      out({event:"done",exit_code:0});
      out({event:"stdout",data:"after-done"});
    `);
    const events = (await collect(callBridgeStream({ op: "run" }))) as {
      event: string;
    }[];
    expect(events.map((e) => e.event)).toEqual(["stdout", "stderr", "done"]);
  });

  it("throws when the stream ends without a done event", async () => {
    fakeBridge(`console.log(JSON.stringify({event:"stdout",data:"a"}));`);
    const seen: unknown[] = [];
    await expect(
      (async () => {
        for await (const ev of callBridgeStream({ op: "run" })) seen.push(ev);
      })(),
    ).rejects.toMatchObject({ status: 502 });
    expect(seen).toHaveLength(1);
  });

  it("throws a timeout error instead of ending silently", async () => {
    fakeBridge(`
      console.log(JSON.stringify({event:"stdout",data:"a"}));
      setInterval(() => {}, 1000);
    `);
    await expect(collect(callBridgeStream({ op: "run" }, 300))).rejects.toThrow(
      /timed out/,
    );
  });

  it("stops at an ok:false reply", async () => {
    fakeBridge(`console.log(JSON.stringify({ok:false,error:"nope"}));`);
    expect(await collect(callBridgeStream({ op: "run" }))).toEqual([
      { ok: false, error: "nope" },
    ]);
  });

  it("rejects a stream that exceeds the stdout cap and kills the child", async () => {
    const pidFile = join(dir, "overflow-pid");
    fakeBridge(`
      require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      const chunk = "x".repeat(1024 * 1024);
      for (let i = 0; i < 12; i++) {
        console.log(JSON.stringify({ event: "stdout", data: chunk }));
      }
      setInterval(() => {}, 1000);
    `);
    await expect(collect(callBridgeStream({ op: "run" }))).rejects.toMatchObject({
      status: 502,
      message: expect.stringMatching(/exceeded/),
    });
    const pid = Number(readFileSync(pidFile, "utf8"));
    const deadline = Date.now() + 2000;
    let alive = true;
    while (alive && Date.now() < deadline) {
      try {
        process.kill(pid, 0);
        await new Promise((r) => setTimeout(r, 25));
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  });

  it("stops the child when the caller aborts", async () => {
    const pidFile = join(dir, "abort-pid");
    fakeBridge(`
      require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      console.log(JSON.stringify({event:"stdout",data:"a"}));
      setInterval(() => {}, 1000);
    `);
    const abort = new AbortController();
    const stream = callBridgeStream({ op: "run" }, 5_000, abort.signal);
    await stream.next();
    abort.abort();
    await stream.return(undefined);
    const pid = Number(readFileSync(pidFile, "utf8"));
    const deadline = Date.now() + 2000;
    let alive = true;
    while (alive && Date.now() < deadline) {
      try {
        process.kill(pid, 0);
        await new Promise((r) => setTimeout(r, 25));
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  });

  it("kills the child when the consumer stops early", async () => {
    const pidFile = join(dir, "pid");
    fakeBridge(`
      require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      console.log(JSON.stringify({event:"stdout",data:"a"}));
      setInterval(() => {}, 1000);
    `);
    const stream = callBridgeStream({ op: "run" });
    await stream.next();
    await stream.return(undefined);
    const pid = Number(readFileSync(pidFile, "utf8"));
    const deadline = Date.now() + 2000;
    let alive = true;
    while (alive && Date.now() < deadline) {
      try {
        process.kill(pid, 0);
        await new Promise((r) => setTimeout(r, 25));
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
    expect(existsSync(pidFile)).toBe(true);
  });
});

describe("python bridge", () => {
  it("rejects unknown ops with a structured error", async () => {
    const res = await callBridge({ op: "does-not-exist" }, 20_000);
    expect(res).toMatchObject({ ok: false, code: "bad_request" });
  });
});
