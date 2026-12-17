import {
  badRequest,
  notFound,
  payloadTooLarge,
} from "../errors";
import {
  bridgeConnect,
  bridgeCreate,
  bridgeKill,
  bridgeLs,
  bridgeRead,
  bridgeRunArgv,
  bridgeRunArgvStream,
  bridgeStatus,
  bridgeWrite,
  resolveMode,
} from "./bridge";
import {
  getOwned,
  listOwned,
  removeSandbox,
  reserveSlot,
  saveSandbox,
} from "./registry";
import {
  createMockSandbox,
  hydrateMockFromRegistry,
  killMockSandbox,
  listMockFiles,
  readMockFile,
  runMockScript,
  streamMockScript,
  writeMockFile,
} from "./store";
import type {
  FileEntry,
  RunResult,
  ShoreSandbox,
  ShoreStatus,
} from "./types";
import { ALLOWED_FLAVORS, ALLOWED_IMAGES } from "./types";
export { SAMPLE_SNIPPETS } from "./snippets";

function assertImageFlavor(image: string, flavor: string): void {
  if (!(ALLOWED_IMAGES as readonly string[]).includes(image)) {
    throw badRequest(`Image not allowed: ${image}`);
  }
  if (!(ALLOWED_FLAVORS as readonly string[]).includes(flavor)) {
    throw badRequest(`Flavor not allowed: ${flavor}`);
  }
}

function assertLanguage(language: string): asserts language is "python" | "bash" {
  if (language !== "python" && language !== "bash") {
    throw badRequest("language must be python or bash");
  }
}

const DEFAULT_IDLE_TIMEOUT = 600;
const MAX_IDLE_TIMEOUT = 86_400;

function parseIdleTimeout(value: number | string | null | undefined): number {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_IDLE_TIMEOUT;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_IDLE_TIMEOUT) {
    throw badRequest(
      `idleTimeout must be an integer from 1 to ${MAX_IDLE_TIMEOUT} seconds`,
    );
  }
  return parsed;
}

function assertCode(code: unknown): asserts code is string {
  if (typeof code !== "string") {
    throw badRequest(
      "Provide code to run. Arbitrary shell cmd is not available on the public API.",
    );
  }
  if (code.length > 200_000) {
    throw payloadTooLarge("Code too large (200KB max).");
  }
}

export async function getStatus(): Promise<ShoreStatus> {
  return bridgeStatus();
}

export async function listSandboxes(ownerId: string): Promise<ShoreSandbox[]> {
  const owned = listOwned(ownerId);
  for (const box of owned) {
    if (box.mode === "mock") hydrateMockFromRegistry(box);
  }
  return owned;
}

export async function createSandbox(
  ownerId: string,
  input?: {
    image?: string;
    flavor?: string;
    label?: string;
    idleTimeout?: number | string | null;
  },
): Promise<ShoreSandbox> {
  const image = input?.image ?? "python:3.12";
  const flavor = input?.flavor ?? "cpu-basic";
  assertImageFlavor(image, flavor);
  const idleTimeout = parseIdleTimeout(input?.idleTimeout);

  const release = reserveSlot(ownerId);
  try {
    const spec = {
      image,
      flavor,
      label: input?.label,
      idleTimeout,
      ownerId,
    };
    const box =
      resolveMode() === "live"
        ? await bridgeCreate(spec)
        : createMockSandbox(spec);
    try {
      saveSandbox(box);
    } catch (error) {
      // Don't leave a billable sandbox that no registry entry points at.
      if (box.mode === "live") await bridgeKill(box.id).catch(() => {});
      else killMockSandbox(box.id);
      throw error;
    }
    return box;
  } finally {
    release();
  }
}

/** How long a successful live reconnect is trusted before the next operation re-checks. */
function connectTtlMs(): number {
  const n = Number(process.env.SHORE_CONNECT_TTL_MS ?? 30_000);
  return Number.isFinite(n) && n >= 0 ? n : 30_000;
}

const liveConnectedUntil = new Map<string, number>();
const liveAppDirReady = new Set<string>();

function forgetLiveSandbox(id: string): void {
  liveConnectedUntil.delete(id);
  liveAppDirReady.delete(id);
}

export async function requireOwnedSandbox(
  ownerId: string,
  id: string,
): Promise<ShoreSandbox> {
  const box = getOwned(ownerId, id);
  if (!box) throw notFound("Sandbox not found");
  if (box.mode === "mock") hydrateMockFromRegistry(box);
  if (box.mode === "live" && (liveConnectedUntil.get(id) ?? 0) <= Date.now()) {
    try {
      await bridgeConnect(id);
      liveConnectedUntil.set(id, Date.now() + connectTtlMs());
    } catch {
      forgetLiveSandbox(id);
      // still return; the operation itself reports a dead sandbox
    }
  }
  return box;
}

type PreparedRun = { file: string; path: string; argv: string[] };

function prepareRun(
  language: string,
  filename: string | undefined,
): PreparedRun & { language: "python" | "bash" } {
  assertLanguage(language);
  const file = filename ?? (language === "bash" ? "run.sh" : "main.py");
  if (!/^[A-Za-z0-9._-]+$/.test(file) || /^\.+$/.test(file)) {
    throw badRequest("Invalid filename");
  }
  const path = `/app/${file}`;
  return {
    language,
    file,
    path,
    argv: language === "bash" ? ["bash", path] : ["python3", path],
  };
}

/** Writes the script into a live sandbox, creating /app only once per sandbox. */
async function stageLiveScript(
  id: string,
  path: string,
  code: string,
): Promise<void> {
  if (!liveAppDirReady.has(id)) {
    await bridgeRunArgv(id, ["mkdir", "-p", "/app"]);
    liveAppDirReady.add(id);
  }
  try {
    await bridgeWrite(id, path, code);
  } catch (error) {
    liveAppDirReady.delete(id);
    throw error;
  }
}

export async function runCodeInSandbox(
  ownerId: string,
  id: string,
  language: "python" | "bash",
  code: string,
  filename?: string,
): Promise<{ result: RunResult; path: string }> {
  assertCode(code);
  const run = prepareRun(language, filename);
  const box = await requireOwnedSandbox(ownerId, id);

  if (box.mode === "mock") {
    const result = await runMockScript(id, run.language, run.file, code);
    return { result, path: run.file };
  }

  await stageLiveScript(id, run.path, code);
  const result = await bridgeRunArgv(id, run.argv);
  return { result, path: run.path };
}

export async function* streamCodeInSandbox(
  ownerId: string,
  id: string,
  language: "python" | "bash",
  code: string,
  filename?: string,
  signal?: AbortSignal,
): AsyncGenerator<{ event: string; data?: string; result?: RunResult; path?: string }> {
  assertCode(code);
  const run = prepareRun(language, filename);
  const box = await requireOwnedSandbox(ownerId, id);
  if (signal?.aborted) return;

  if (box.mode === "mock") {
    for await (const ev of streamMockScript(id, run.language, run.file, code)) {
      if (signal?.aborted) return;
      yield { ...ev, path: run.file };
    }
    return;
  }

  await stageLiveScript(id, run.path, code);
  if (signal?.aborted) return;
  for await (const ev of bridgeRunArgvStream(id, run.argv, 60, signal)) {
    yield { ...ev, path: run.path };
  }
}

export async function listFiles(
  ownerId: string,
  id: string,
  path = ".",
): Promise<FileEntry[]> {
  await requireOwnedSandbox(ownerId, id);
  if (id.startsWith("mock-")) return listMockFiles(id, path);
  return bridgeLs(id, path.startsWith("/") ? path : `/${path}`);
}

export async function readFile(
  ownerId: string,
  id: string,
  path: string,
): Promise<string> {
  await requireOwnedSandbox(ownerId, id);
  if (id.startsWith("mock-")) return readMockFile(id, path);
  return bridgeRead(id, path.startsWith("/") ? path : `/${path}`);
}

export async function writeFile(
  ownerId: string,
  id: string,
  path: string,
  content: string,
): Promise<void> {
  await requireOwnedSandbox(ownerId, id);
  if (typeof content !== "string") throw badRequest("content must be a string");
  if (content.length > 200_000) throw payloadTooLarge("File too large (200KB max).");
  if (id.startsWith("mock-")) {
    writeMockFile(id, path, content);
    return;
  }
  const full = path.startsWith("/") ? path : `/app/${path}`;
  await bridgeWrite(id, full, content);
}

export async function killSandbox(ownerId: string, id: string): Promise<void> {
  const box = getOwned(ownerId, id);
  if (!box) throw notFound("Sandbox not found");
  if (box.mode === "mock" || id.startsWith("mock-")) {
    killMockSandbox(id);
  } else {
    await bridgeKill(id);
  }
  forgetLiveSandbox(id);
  removeSandbox(ownerId, id);
}
