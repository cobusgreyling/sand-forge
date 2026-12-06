import {
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import type { RunResult, ShoreSandbox } from "./types";

type MockBox = ShoreSandbox & {
  root: string;
};

const globalStore = globalThis as typeof globalThis & {
  __shoreSandboxes?: Map<string, MockBox>;
};

function boxes(): Map<string, MockBox> {
  if (!globalStore.__shoreSandboxes) {
    globalStore.__shoreSandboxes = new Map();
  }
  return globalStore.__shoreSandboxes;
}

function assertInsideRoot(root: string, relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, "").replace(/\0/g, "");
  if (!cleaned || cleaned.includes("..")) {
    throw new Error("Invalid path");
  }
  const target = resolve(root, cleaned);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new Error("Path escapes sandbox root");
  }
  return target;
}

export function listMockSandboxes(): ShoreSandbox[] {
  return [...boxes().values()]
    .map(({ root: _root, ...rest }) => rest)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getMockSandbox(id: string): MockBox | undefined {
  return boxes().get(id);
}

export function createMockSandbox(input?: {
  image?: string;
  flavor?: string;
  label?: string;
}): ShoreSandbox {
  const id = `mock-${randomUUID().slice(0, 8)}`;
  const root = join(tmpdir(), "shore-mock", id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, "README.txt"),
    "Shore mock sandbox — local demo runtime (not a Hugging Face Job).\n",
  );

  const sandbox: MockBox = {
    id,
    image: input?.image ?? "python:3.12",
    flavor: input?.flavor ?? "cpu-basic",
    mode: "mock",
    createdAt: new Date().toISOString(),
    label: input?.label,
    root,
  };
  boxes().set(id, sandbox);
  const { root: _root, ...publicBox } = sandbox;
  return publicBox;
}

export function writeMockFile(id: string, path: string, content: string): void {
  const box = boxes().get(id);
  if (!box) throw new Error(`Sandbox not found: ${id}`);
  if (content.length > 200_000) {
    throw new Error("File too large for mock sandbox (200KB max).");
  }
  const target = assertInsideRoot(box.root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
}

function simulateScript(
  language: "python" | "bash",
  code: string,
): RunResult {
  const normalized = code.replace(/\s+/g, " ").trim();
  if (
    language === "python" &&
    /Shore online/i.test(code) &&
    /(40\s*\+\s*2|40\+2)/.test(code)
  ) {
    return { exit_code: 0, stdout: "Shore online\n42\n", stderr: "" };
  }
  if (language === "bash" && /uname|python3 --version|pwd|ls/.test(code)) {
    return {
      exit_code: 0,
      stdout:
        "Linux shore-mock 6.x x86_64\nPython 3.12.x\n/mock\nREADME.txt\n",
      stderr: "",
    };
  }
  if (language === "python" && /numpy/.test(code)) {
    return {
      exit_code: 1,
      stdout: "",
      stderr:
        "numpy not installed in this box\ntip: add HF_TOKEN for a live sandbox, then pip install numpy\n",
    };
  }
  return {
    exit_code: 0,
    stdout: `[mock simulation]\n${language} snippet accepted (${normalized.slice(0, 120)}${normalized.length > 120 ? "…" : ""})\nAdd HF_TOKEN to execute on a real Hugging Face Sandbox.\n`,
    stderr: "",
  };
}

export async function runMockScript(
  id: string,
  language: "python" | "bash",
  filename: string,
  code: string,
): Promise<RunResult> {
  const box = boxes().get(id);
  if (!box) throw new Error(`Sandbox not found: ${id}`);
  if (!existsSync(box.root)) {
    mkdirSync(box.root, { recursive: true });
  }
  // Mock never executes visitor code on the host. Add HF_TOKEN for real sandboxes.
  void filename;
  return simulateScript(language, code);
}

export function killMockSandbox(id: string): boolean {
  const box = boxes().get(id);
  if (!box) return false;
  try {
    rmSync(box.root, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
  boxes().delete(id);
  return true;
}

export function listMockFiles(id: string): string[] {
  const box = boxes().get(id);
  if (!box || !existsSync(box.root)) return [];
  return readdirSync(box.root).slice(0, 40);
}
