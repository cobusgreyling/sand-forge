import { spawn } from "node:child_process";
import { join } from "node:path";
import type { RunResult, ShoreSandbox, ShoreStatus } from "./types";

type BridgeResponse = {
  ok: boolean;
  error?: string;
  code?: string;
  mode?: "mock" | "live";
  has_token?: boolean;
  hub_ok?: boolean;
  message?: string;
  sandbox?: {
    id: string;
    image: string;
    flavor: string;
    mode: "live";
  };
  exit_code?: number;
  stdout?: string;
  stderr?: string;
  path?: string;
  bytes?: number;
  id?: string;
  killed?: boolean;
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
      reject(new Error(`Bridge timed out after ${timeoutMs}ms`));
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
          new Error(
            stderr.trim() || "Bridge returned no JSON response from Python.",
          ),
        );
        return;
      }
      try {
        resolve(JSON.parse(line) as BridgeResponse);
      } catch {
        reject(new Error(`Bridge returned invalid JSON: ${line}`));
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

export async function bridgeStatus(): Promise<ShoreStatus> {
  if (!hasLiveToken()) {
    return {
      mode: "mock",
      has_token: false,
      hub_ok: true,
      message:
        "No HF_TOKEN — using Shore's local mock runtime. Add a Hugging Face token to spin up real sandboxes.",
    };
  }

  const res = await callBridge({ op: "status" }, 20_000);
  if (!res.ok) {
    return {
      mode: "mock",
      has_token: true,
      hub_ok: false,
      message: res.error || "Live bridge failed; falling back to mock.",
    };
  }

  return {
    mode: res.mode === "live" ? "live" : "mock",
    has_token: Boolean(res.has_token),
    hub_ok: Boolean(res.hub_ok),
    message: res.message || "Ready.",
  };
}

export async function bridgeCreate(input: {
  image?: string;
  flavor?: string;
  label?: string;
}): Promise<ShoreSandbox> {
  const res = await callBridge({
    op: "create",
    image: input.image ?? "python:3.12",
    flavor: input.flavor ?? "cpu-basic",
    labels: {
      shore: "1",
      ...(input.label ? { label: input.label } : {}),
    },
  });

  if (!res.ok || !res.sandbox) {
    throw new Error(res.error || "Failed to create live sandbox.");
  }

  return {
    id: res.sandbox.id,
    image: res.sandbox.image,
    flavor: res.sandbox.flavor,
    mode: "live",
    createdAt: new Date().toISOString(),
    label: input.label,
  };
}

export async function bridgeRun(
  id: string,
  cmd: string,
  timeout = 60,
): Promise<RunResult> {
  const res = await callBridge({ op: "run", id, cmd, timeout }, (timeout + 30) * 1000);
  if (!res.ok) {
    throw new Error(res.error || "Failed to run command.");
  }
  return {
    exit_code: res.exit_code ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

export async function bridgeWrite(
  id: string,
  path: string,
  content: string,
): Promise<void> {
  const res = await callBridge({ op: "write", id, path, content });
  if (!res.ok) {
    throw new Error(res.error || "Failed to write file.");
  }
}

export async function bridgeKill(id: string): Promise<void> {
  const res = await callBridge({ op: "kill", id }, 60_000);
  if (!res.ok) {
    throw new Error(res.error || "Failed to kill sandbox.");
  }
}
