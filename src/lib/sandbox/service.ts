import {
  bridgeCreate,
  bridgeKill,
  bridgeRun,
  bridgeStatus,
  bridgeWrite,
  resolveMode,
} from "./bridge";
import {
  createMockSandbox,
  getMockSandbox,
  killMockSandbox,
  listMockSandboxes,
  runMockScript,
  writeMockFile,
} from "./store";
import type { RunResult, ShoreSandbox, ShoreStatus } from "./types";

const liveMemory = globalThis as typeof globalThis & {
  __shoreLive?: Map<string, ShoreSandbox>;
};

function liveBoxes(): Map<string, ShoreSandbox> {
  if (!liveMemory.__shoreLive) {
    liveMemory.__shoreLive = new Map();
  }
  return liveMemory.__shoreLive;
}

export async function getStatus(): Promise<ShoreStatus> {
  return bridgeStatus();
}

export async function listSandboxes(): Promise<ShoreSandbox[]> {
  const mocks = listMockSandboxes();
  const lives = [...liveBoxes().values()];
  return [...lives, ...mocks].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export async function createSandbox(input?: {
  image?: string;
  flavor?: string;
  label?: string;
}): Promise<ShoreSandbox> {
  if (resolveMode() === "live") {
    const box = await bridgeCreate(input ?? {});
    liveBoxes().set(box.id, box);
    return box;
  }
  return createMockSandbox(input);
}

export async function runCodeInSandbox(
  id: string,
  language: "python" | "bash",
  code: string,
  filename?: string,
): Promise<{ result: RunResult; path: string }> {
  const file =
    filename ?? (language === "bash" ? "run.sh" : "main.py");

  if (id.startsWith("mock-") || getMockSandbox(id)) {
    writeMockFile(id, file, code);
    const result = await runMockScript(id, language, file, code);
    return { result, path: file };
  }

  const path = `/app/${file}`;
  await bridgeRun(id, "mkdir -p /app");
  await bridgeWrite(id, path, code);
  const cmd =
    language === "bash"
      ? ["bash", path]
      : ["python3", path];
  // Prefer argv list on the bridge by wrapping as a safe joined command for now.
  const result = await bridgeRun(id, `${cmd[0]} ${cmd[1]}`);
  return { result, path };
}

export async function runShellInSandbox(
  id: string,
  cmd: string,
): Promise<RunResult> {
  if (id.startsWith("mock-") || getMockSandbox(id)) {
    throw new Error(
      "Arbitrary shell commands are disabled in mock mode. Run a python/bash snippet instead, or add HF_TOKEN for live Hugging Face Sandboxes.",
    );
  }
  return bridgeRun(id, cmd);
}

export async function killSandbox(id: string): Promise<void> {
  if (id.startsWith("mock-") || getMockSandbox(id)) {
    if (!killMockSandbox(id)) {
      throw new Error(`Sandbox not found: ${id}`);
    }
    return;
  }
  await bridgeKill(id);
  liveBoxes().delete(id);
}

export { SAMPLE_SNIPPETS } from "./snippets";
