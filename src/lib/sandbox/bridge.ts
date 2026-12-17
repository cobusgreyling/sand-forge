import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { upstream } from "../errors";
import { maxSandboxes } from "./registry";
import type {
  FileEntry,
  RunResult,
  ShoreSandbox,
  ShoreStatus,
} from "./types";
import {
  ALLOWED_FLAVORS,
  ALLOWED_IMAGES,
} from "./types";

type BridgeResponse = {
  ok?: boolean;
  error?: string;
  code?: string;
  mode?: "mock" | "live";
  has_token?: boolean;
  hub_ok?: boolean;
  message?: string;
  sandbox?: {
    id: string;
    image?: string;
    flavor?: string;
    mode: "live";
    idle_timeout?: number | string | null;
  };
  exit_code?: number;
  stdout?: string;
  stderr?: string;
  path?: string;
  content?: string;
  entries?: FileEntry[];
  event?: string;
  data?: string;
};

const MAX_STDOUT_BYTES = 10 * 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;

function bridgePath(): string {
  return process.env.SHORE_BRIDGE_PATH || join(process.cwd(), "python", "shore_bridge.py");
}

function pythonBin(): string {
  return process.env.SHORE_PYTHON || "python3";
}

function hasLiveToken(): boolean {
  return Boolean(process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN);
}

export function resolveMode(): "mock" | "live" {
  return hasLiveToken() ? "live" : "mock";
}

function bridgeEnv(): NodeJS.ProcessEnv {
  const home = process.env.HOME;
  if (!home) return { ...process.env };
  return {
    ...process.env,
    PATH: `${home}/.local/bin:${process.env.PATH ?? ""}`,
  };
}

/** Collects text up to a byte budget, then drops the rest. */
function boundedCollector(limit: number) {
  let text = "";
  let bytes = 0;
  return {
    push(chunk: Buffer) {
      if (bytes >= limit) return;
      const room = limit - bytes;
      text += (chunk.length > room ? chunk.subarray(0, room) : chunk).toString("utf8");
      bytes += Math.min(chunk.length, room);
    },
    get text() {
      return text;
    },
  };
}

function spawnBridge(payload: Record<string, unknown>): ChildProcessWithoutNullStreams {
  const child = spawn(pythonBin(), [bridgePath()], {
    env: bridgeEnv(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  // A bridge that exits before reading stdin raises EPIPE; the close handler reports the real cause.
  child.stdin.on("error", () => {});
  child.stdin.write(JSON.stringify(payload));
  child.stdin.end();
  return child;
}

export async function callBridge(
  payload: Record<string, unknown>,
  timeoutMs = 130_000,
): Promise<BridgeResponse> {
  return new Promise((resolve, reject) => {
    const child = spawnBridge(payload);
    const stdout = boundedCollector(MAX_STDOUT_BYTES);
    const stderr = boundedCollector(MAX_STDERR_BYTES);
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(upstream(`Failed to start bridge: ${error.message}`));
    });

    child.on("close", () => {
      clearTimeout(timer);
      if (timedOut) {
        reject(upstream(`Bridge timed out after ${timeoutMs}ms`));
        return;
      }
      const line = stdout.text.trim().split("\n").filter(Boolean).at(-1);
      if (!line) {
        reject(
          upstream(
            stderr.text.trim() || "Bridge returned no JSON response from Python.",
          ),
        );
        return;
      }
      try {
        resolve(JSON.parse(line) as BridgeResponse);
      } catch {
        reject(upstream(`Bridge returned invalid JSON: ${line.slice(0, 200)}`));
      }
    });
  });
}

/**
 * Streams NDJSON events from the bridge. Ends after a `done` event or an
 * `ok: false` reply, and throws if the process times out or exits without one.
 * Abandoning the iterator early kills the child process.
 */
export async function* callBridgeStream(
  payload: Record<string, unknown>,
  timeoutMs = 130_000,
  signal?: AbortSignal,
): AsyncGenerator<BridgeResponse> {
  if (signal?.aborted) return;

  const child = spawnBridge({ ...payload, stream: true });
  const stderr = boundedCollector(MAX_STDERR_BYTES);
  const decoder = new StringDecoder("utf8");

  const queue: BridgeResponse[] = [];
  let buffer = "";
  let stdoutBytes = 0;
  let wake: (() => void) | null = null;
  let closed = false;
  let timedOut = false;
  let overflowed = false;
  let aborted = false;
  let spawnError: Error | null = null;

  const notify = () => {
    wake?.();
    wake = null;
  };

  const enqueue = (line: string) => {
    if (!line.trim()) return;
    try {
      queue.push(JSON.parse(line) as BridgeResponse);
    } catch {
      console.warn("[shore] ignoring non-JSON bridge output:", line.slice(0, 200));
    }
  };

  const stopChild = () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  };

  const onAbort = () => {
    aborted = true;
    stopChild();
    notify();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    stopChild();
  }, timeoutMs);

  child.stdout.on("data", (chunk: Buffer) => {
    if (overflowed || aborted) return;
    stdoutBytes += chunk.length;
    if (stdoutBytes > MAX_STDOUT_BYTES) {
      overflowed = true;
      stopChild();
      notify();
      return;
    }
    buffer += decoder.write(chunk);
    if (Buffer.byteLength(buffer, "utf8") > MAX_STDOUT_BYTES) {
      overflowed = true;
      stopChild();
      notify();
      return;
    }
    const parts = buffer.split("\n");
    buffer = parts.pop() ?? "";
    parts.forEach(enqueue);
    notify();
  });
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.on("error", (error) => {
    spawnError = error;
    closed = true;
    notify();
  });
  child.on("close", () => {
    if (!overflowed && !aborted) {
      buffer += decoder.end();
      enqueue(buffer);
    }
    buffer = "";
    closed = true;
    notify();
  });

  try {
    for (;;) {
      if (aborted || signal?.aborted) return;
      while (queue.length) {
        const item = queue.shift()!;
        yield item;
        if (item.event === "done" || item.ok === false) return;
      }
      if (closed) {
        if (aborted || signal?.aborted) return;
        if (spawnError) {
          throw upstream(`Failed to start bridge: ${(spawnError as Error).message}`);
        }
        if (timedOut) throw upstream(`Bridge timed out after ${timeoutMs}ms`);
        if (overflowed) {
          throw upstream(`Bridge output exceeded ${MAX_STDOUT_BYTES} bytes`);
        }
        throw upstream(
          stderr.text.trim() || "Bridge stream ended without a result.",
        );
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    stopChild();
  }
}

export async function bridgeStatus(): Promise<ShoreStatus> {
  const base = {
    max_sandboxes: maxSandboxes(),
    images: [...ALLOWED_IMAGES],
    flavors: [...ALLOWED_FLAVORS],
  };

  if (!hasLiveToken()) {
    return {
      mode: "mock",
      has_token: false,
      hub_ok: true,
      message:
        "No HF_TOKEN — using Shore's mock simulation. Add a Hugging Face token for real sandboxes.",
      ...base,
    };
  }

  try {
    const res = await callBridge({ op: "status" }, 20_000);
    if (!res.ok) {
      return {
        mode: "live",
        has_token: true,
        hub_ok: false,
        message:
          res.error ||
          "Live bridge failed. A token is set, so creates still target Hugging Face.",
        ...base,
      };
    }

    return {
      mode: "live",
      has_token: true,
      hub_ok: Boolean(res.hub_ok),
      message: res.message || "Ready.",
      ...base,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Live bridge failed.";
    return {
      mode: "live",
      has_token: true,
      hub_ok: false,
      message: `${message} A token is set, so creates still target Hugging Face.`,
      ...base,
    };
  }
}

export async function bridgeCreate(input: {
  image: string;
  flavor: string;
  label?: string;
  idleTimeout?: number | string | null;
  ownerId: string;
}): Promise<ShoreSandbox> {
  const res = await callBridge({
    op: "create",
    image: input.image,
    flavor: input.flavor,
    idle_timeout: input.idleTimeout ?? 600,
    labels: {
      shore: "1",
      shore_owner: input.ownerId.slice(0, 64),
      ...(input.label ? { label: input.label } : {}),
    },
  });

  if (!res.ok || !res.sandbox) {
    throw upstream(res.error || "Failed to create live sandbox.");
  }

  return {
    id: res.sandbox.id,
    image: input.image,
    flavor: input.flavor,
    mode: "live",
    createdAt: new Date().toISOString(),
    label: input.label,
    idleTimeout: input.idleTimeout ?? 600,
    ownerId: input.ownerId,
  };
}

export async function bridgeConnect(id: string): Promise<void> {
  const res = await callBridge({ op: "connect", id }, 60_000);
  if (!res.ok) throw upstream(res.error || "Failed to reconnect sandbox.");
}

export async function bridgeRunArgv(
  id: string,
  argv: string[],
  timeout = 60,
): Promise<RunResult> {
  const res = await callBridge(
    { op: "run", id, argv, timeout },
    (timeout + 30) * 1000,
  );
  if (res.ok === false) throw upstream(res.error || "Failed to run command.");
  return {
    exit_code: res.exit_code ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

export async function* bridgeRunArgvStream(
  id: string,
  argv: string[],
  timeout = 60,
  signal?: AbortSignal,
): AsyncGenerator<{ event: string; data?: string; result?: RunResult }> {
  for await (const msg of callBridgeStream(
    { op: "run", id, argv, timeout },
    (timeout + 30) * 1000,
    signal,
  )) {
    if (msg.ok === false) {
      throw upstream(msg.error || "Stream failed");
    }
    if (msg.event === "stdout" || msg.event === "stderr") {
      yield { event: msg.event, data: msg.data || "" };
    } else if (msg.event === "done") {
      yield {
        event: "done",
        result: {
          exit_code: msg.exit_code ?? 1,
          stdout: msg.stdout ?? "",
          stderr: msg.stderr ?? "",
        },
      };
    }
  }
}

export async function bridgeWrite(
  id: string,
  path: string,
  content: string,
): Promise<void> {
  const res = await callBridge({ op: "write", id, path, content });
  if (!res.ok) throw upstream(res.error || "Failed to write file.");
}

export async function bridgeRead(id: string, path: string): Promise<string> {
  const res = await callBridge({ op: "read", id, path });
  if (!res.ok) throw upstream(res.error || "Failed to read file.");
  return res.content ?? "";
}

export async function bridgeLs(
  id: string,
  path = "/",
): Promise<FileEntry[]> {
  const res = await callBridge({ op: "ls", id, path });
  if (!res.ok) throw upstream(res.error || "Failed to list files.");
  return res.entries ?? [];
}

export async function bridgeKill(id: string): Promise<void> {
  const res = await callBridge({ op: "kill", id }, 60_000);
  if (!res.ok) throw upstream(res.error || "Failed to kill sandbox.");
}
