import {
  badRequest,
  limitReached,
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
  countOwned,
  getOwned,
  listOwned,
  maxSandboxes,
  removeSandbox,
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
  if (countOwned(ownerId) >= maxSandboxes()) {
    throw limitReached(
      `Sandbox limit reached (${maxSandboxes()}). Kill one before creating another.`,
    );
  }

  const image = input?.image ?? "python:3.12";
  const flavor = input?.flavor ?? "cpu-basic";
  assertImageFlavor(image, flavor);

  let box: ShoreSandbox;
  if (resolveMode() === "live") {
    box = await bridgeCreate({
      image,
      flavor,
      label: input?.label,
      idleTimeout: input?.idleTimeout ?? 600,
      ownerId,
    });
  } else {
    box = createMockSandbox({
      image,
      flavor,
      label: input?.label,
      idleTimeout: input?.idleTimeout ?? 600,
      ownerId,
    });
  }
  saveSandbox(box);
  return box;
}

export async function requireOwnedSandbox(
  ownerId: string,
  id: string,
): Promise<ShoreSandbox> {
  const box = getOwned(ownerId, id);
  if (!box) throw notFound("Sandbox not found");
  if (box.mode === "mock") hydrateMockFromRegistry(box);
  if (box.mode === "live") {
    try {
      await bridgeConnect(id);
    } catch {
      // still return; run may fail if dead
    }
  }
  return box;
}

export async function runCodeInSandbox(
  ownerId: string,
  id: string,
  language: "python" | "bash",
  code: string,
  filename?: string,
): Promise<{ result: RunResult; path: string }> {
  assertLanguage(language);
  await requireOwnedSandbox(ownerId, id);
  const file =
    filename ?? (language === "bash" ? "run.sh" : "main.py");
  if (!/^[A-Za-z0-9._-]+$/.test(file)) {
    throw badRequest("Invalid filename");
  }

  if (id.startsWith("mock-")) {
    const result = await runMockScript(id, language, file, code);
    return { result, path: file };
  }

  const path = `/app/${file}`;
  await bridgeRunArgv(id, ["mkdir", "-p", "/app"]);
  await bridgeWrite(id, path, code);
  const argv =
    language === "bash" ? ["bash", path] : ["python3", path];
  const result = await bridgeRunArgv(id, argv);
  return { result, path };
}

export async function* streamCodeInSandbox(
  ownerId: string,
  id: string,
  language: "python" | "bash",
  code: string,
  filename?: string,
): AsyncGenerator<{ event: string; data?: string; result?: RunResult; path?: string }> {
  assertLanguage(language);
  await requireOwnedSandbox(ownerId, id);
  const file =
    filename ?? (language === "bash" ? "run.sh" : "main.py");
  if (!/^[A-Za-z0-9._-]+$/.test(file)) {
    throw badRequest("Invalid filename");
  }

  if (id.startsWith("mock-")) {
    for await (const ev of streamMockScript(id, language, file, code)) {
      yield { ...ev, path: file };
    }
    return;
  }

  const path = `/app/${file}`;
  await bridgeRunArgv(id, ["mkdir", "-p", "/app"]);
  await bridgeWrite(id, path, code);
  const argv =
    language === "bash" ? ["bash", path] : ["python3", path];
  for await (const ev of bridgeRunArgvStream(id, argv)) {
    yield { ...ev, path };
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
  removeSandbox(ownerId, id);
}
