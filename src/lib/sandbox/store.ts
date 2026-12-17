import {
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { badRequest, notFound, payloadTooLarge } from "../errors";
import type { FileEntry, RunResult, ShoreSandbox } from "./types";

type MockBox = ShoreSandbox & { root: string };

const globalStore = globalThis as typeof globalThis & {
  __shoreMocks?: Map<string, MockBox>;
};

function boxes(): Map<string, MockBox> {
  if (!globalStore.__shoreMocks) globalStore.__shoreMocks = new Map();
  return globalStore.__shoreMocks;
}

function assertInsideRoot(root: string, relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, "").replace(/\0/g, "");
  if (!cleaned || cleaned.includes("..")) throw badRequest("Invalid path");
  const target = resolve(root, cleaned);
  if (target !== root && !target.startsWith(root + sep)) {
    throw badRequest("Path escapes sandbox root");
  }
  return target;
}

export function createMockSandbox(input: {
  image: string;
  flavor: string;
  label?: string;
  idleTimeout?: number | string | null;
  ownerId: string;
}): ShoreSandbox {
  const id = `mock-${randomUUID().slice(0, 8)}`;
  const root = join(tmpdir(), "shore-mock", id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, "README.txt"),
    "Shore mock sandbox — simulated runtime (not a Hugging Face Job).\n",
  );

  const pub: ShoreSandbox = {
    id,
    image: input.image,
    flavor: input.flavor,
    mode: "mock",
    createdAt: new Date().toISOString(),
    label: input.label,
    idleTimeout: input.idleTimeout ?? 600,
    ownerId: input.ownerId,
  };
  boxes().set(id, { ...pub, root });
  return pub;
}

export function getMockRoot(id: string): string | undefined {
  return boxes().get(id)?.root;
}

export function writeMockFile(id: string, path: string, content: string): void {
  const box = boxes().get(id);
  if (!box) throw notFound(`Sandbox not found: ${id}`);
  if (content.length > 200_000) {
    throw payloadTooLarge("File too large for mock sandbox (200KB max).");
  }
  const target = assertInsideRoot(box.root, path);
  if (existsSync(target) && statSync(target).isDirectory()) {
    throw badRequest(`Path is a directory: ${path}`);
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
}

export function readMockFile(id: string, path: string): string {
  const box = boxes().get(id);
  if (!box) throw notFound(`Sandbox not found: ${id}`);
  const target = assertInsideRoot(box.root, path);
  try {
    if (existsSync(target) && statSync(target).isDirectory()) {
      throw badRequest(`Path is a directory: ${path}`);
    }
    return readFileSync(target, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw notFound(`File not found: ${path}`);
    if (code === "EISDIR") throw badRequest(`Path is a directory: ${path}`);
    throw error;
  }
}

export function listMockFiles(id: string, path = "."): FileEntry[] {
  const box = boxes().get(id);
  if (!box) throw notFound(`Sandbox not found: ${id}`);
  const dir = path === "." || path === "/" ? box.root : assertInsideRoot(box.root, path);
  if (!existsSync(dir)) return [];
  if (!statSync(dir).isDirectory()) {
    throw badRequest(`Path is not a directory: ${path}`);
  }
  return readdirSync(dir)
    .slice(0, 100)
    .map((name) => {
      const full = join(dir, name);
      const st = statSync(full);
      const rel =
        path === "." || path === "/"
          ? name
          : `${path.replace(/\/$/, "")}/${name}`;
      return {
        name,
        path: rel,
        type: st.isDirectory() ? ("dir" as const) : ("file" as const),
        size: st.isFile() ? st.size : undefined,
      };
    });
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

export async function* streamMockScript(
  id: string,
  language: "python" | "bash",
  filename: string,
  code: string,
): AsyncGenerator<{ event: string; data?: string; result?: RunResult }> {
  writeMockFile(id, filename, code);
  const result = simulateScript(language, code);
  if (result.stdout) {
    for (const line of result.stdout.split("\n")) {
      if (line === "" && !result.stdout.endsWith("\n")) continue;
      yield { event: "stdout", data: line + "\n" };
    }
  }
  if (result.stderr) {
    yield { event: "stderr", data: result.stderr };
  }
  yield { event: "done", result };
}

export async function runMockScript(
  id: string,
  language: "python" | "bash",
  filename: string,
  code: string,
): Promise<RunResult> {
  writeMockFile(id, filename, code);
  return simulateScript(language, code);
}

const MOCK_ID = /^mock-[A-Za-z0-9-]+$/;

function mockRoot(id: string): string {
  return join(tmpdir(), "shore-mock", id);
}

export function killMockSandbox(id: string): boolean {
  const box = boxes().get(id);
  if (!box && !MOCK_ID.test(id)) return false;
  const root = box?.root ?? mockRoot(id);
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // ignore
  }
  boxes().delete(id);
  return true;
}

export function hydrateMockFromRegistry(box: ShoreSandbox): void {
  if (!box.id.startsWith("mock-")) return;
  if (boxes().has(box.id)) return;
  const root = mockRoot(box.id);
  mkdirSync(root, { recursive: true });
  boxes().set(box.id, { ...box, root });
}
