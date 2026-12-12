import { spawn } from "node:child_process";
import { join } from "node:path";
import { upstream } from "../errors";
import type {
  FileEntry,
  RunResult,
  ShoreSandbox,
  ShoreStatus,
} from "./types";
import {
  ALLOWED_FLAVORS,
  ALLOWED_IMAGES,
  DEFAULT_MAX_SANDBOXES,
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

function bridgePath(): string {
  return join(process.cwd(), "python", "shore_bridge.py");
}

function hasLiveToken(): boolean {
  return Boolean(process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN);
}

export function resolveMode(): "mock" | "live" {
  return hasLiveToken() ? "live" : "mock";
}

export async function callBridge(
  payload: Record<string, unknown>,
  timeoutMs = 130_000,
): Promise<BridgeResponse> {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", [bridgePath()], {
      env: {
        ...process.env,
        PATH: `${process.env.HOME}/.local/bin:${process.env.PATH ?? ""}`,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(upstream(`Bridge timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", () => {
      clearTimeout(timer);
      const line = stdout.trim().split("\n").filter(Boolean).at(-1);
      if (!line) {
        reject(
          upstream(
            stderr.trim() || "Bridge returned no JSON response from Python.",
          ),
        );
        return;
      }
      try {
        resolve(JSON.parse(line) as BridgeResponse);
      } catch {
        reject(upstream(`Bridge returned invalid JSON: ${line}`));
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

export async function* callBridgeStream(
  payload: Record<string, unknown>,
  timeoutMs = 130_000,
): AsyncGenerator<BridgeResponse> {
  const child = spawn("python3", [bridgePath()], {
    env: {
      ...process.env,
      PATH: `${process.env.HOME}/.local/bin:${process.env.PATH ?? ""}`,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let buffer = "";
  let stderr = "";
  let settled = false;

  const timer = setTimeout(() => {
    child.kill("SIGKILL");
  }, timeoutMs);

  const queue: BridgeResponse[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  let failure: Error | null = null;

  const notify = () => {
    wake?.();
    wake = null;
  };

  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    const parts = buffer.split("\n");
    buffer = parts.pop() || "";
    for (const line of parts) {
      if (!line.trim()) continue;
      try {
        queue.push(JSON.parse(line) as BridgeResponse);
        notify();
      } catch {
        // ignore partial junk
      }
    }
  });

  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });

  child.on("error", (error) => {
    failure = error;
    closed = true;
    notify();
  });

  child.on("close", () => {
    clearTimeout(timer);
    closed = true;
    if (buffer.trim()) {
      try {
        queue.push(JSON.parse(buffer.trim()) as BridgeResponse);
      } catch {
        // ignore
      }
    }
    if (!queue.length && !failure) {
      failure = upstream(
        stderr.trim() || "Bridge stream closed without events.",
      );
    }
    notify();
  });

  child.stdin.write(JSON.stringify({ ...payload, stream: true }));
  child.stdin.end();

  while (!settled) {
    while (queue.length) {
      const item = queue.shift()!;
      yield item;
      if (item.event === "done" || item.ok === false) {
        settled = true;
        break;
      }
    }
    if (settled) break;
    if (closed) {
      if (failure) throw failure;
      break;
    }
    await new Promise<void>((r) => {
      wake = r;
    });
  }
}

export async function bridgeStatus(): Promise<ShoreStatus> {
  const base = {
    max_sandboxes: Number(process.env.SHORE_MAX_SANDBOXES || DEFAULT_MAX_SANDBOXES),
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

  const res = await callBridge({ op: "status" }, 20_000);
  if (!res.ok) {
    return {
      mode: "mock",
      has_token: true,
      hub_ok: false,
      message: res.error || "Live bridge failed; falling back to mock.",
      ...base,
    };
  }

  return {
    mode: res.mode === "live" ? "live" : "mock",
    has_token: Boolean(res.has_token),
    hub_ok: Boolean(res.hub_ok),
    message: res.message || "Ready.",
    ...base,
  };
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
): AsyncGenerator<{ event: string; data?: string; result?: RunResult }> {
  for await (const msg of callBridgeStream(
    { op: "run", id, argv, timeout },
    (timeout + 30) * 1000,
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
