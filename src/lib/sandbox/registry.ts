import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { limitReached } from "../errors";
import type { ShoreSandbox } from "./types";
import { DEFAULT_MAX_SANDBOXES } from "./types";

type RegistryFile = {
  sandboxes: ShoreSandbox[];
};

const globalReg = globalThis as typeof globalThis & {
  __shoreRegistry?: Map<string, ShoreSandbox>;
  __shoreRegistryLoaded?: boolean;
};

function dataPath(): string {
  const dir = process.env.SHORE_DATA_DIR || join(process.cwd(), ".data");
  return join(dir, "sandboxes.json");
}

/** Drops in-memory state so the next access reloads from disk (used by tests). */
export function resetRegistryCache(): void {
  globalReg.__shoreRegistry = undefined;
  globalReg.__shoreRegistryLoaded = false;
  pendingCreates.clear();
}

/**
 * Keeps an unreadable registry for inspection instead of silently starting
 * empty and overwriting it on the next save.
 */
function quarantineCorruptFile(error: unknown): void {
  const path = dataPath();
  const backup = `${path}.corrupt-${Date.now()}`;
  console.error(
    `[shore] could not read ${path} (${error instanceof Error ? error.message : error}); moving it to ${backup} and starting empty`,
  );
  try {
    renameSync(path, backup);
  } catch {
    // nothing more we can do; the next save replaces the file
  }
}

function ensureLoaded(): Map<string, ShoreSandbox> {
  if (!globalReg.__shoreRegistry) {
    globalReg.__shoreRegistry = new Map();
  }
  if (!globalReg.__shoreRegistryLoaded) {
    globalReg.__shoreRegistryLoaded = true;
    try {
      if (existsSync(dataPath())) {
        const raw = JSON.parse(
          readFileSync(dataPath(), "utf8"),
        ) as RegistryFile;
        for (const box of raw.sandboxes || []) {
          if (box?.id && box.ownerId) {
            globalReg.__shoreRegistry.set(box.id, box);
          }
        }
      }
    } catch (error) {
      quarantineCorruptFile(error);
    }
  }
  return globalReg.__shoreRegistry;
}

function persist(map: Map<string, ShoreSandbox>): void {
  const path = dataPath();
  mkdirSync(dirname(path), { recursive: true });
  const payload: RegistryFile = {
    sandboxes: [...map.values()].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    ),
  };
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
  renameSync(tmp, path);
}

export function maxSandboxes(): number {
  const n = Number(process.env.SHORE_MAX_SANDBOXES || DEFAULT_MAX_SANDBOXES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_SANDBOXES;
}

export function listOwned(ownerId: string): ShoreSandbox[] {
  const map = ensureLoaded();
  return [...map.values()]
    .filter((s) => s.ownerId === ownerId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getOwned(
  ownerId: string,
  id: string,
): ShoreSandbox | undefined {
  const box = ensureLoaded().get(id);
  if (!box || box.ownerId !== ownerId) return undefined;
  return box;
}

export function saveSandbox(box: ShoreSandbox): void {
  const map = ensureLoaded();
  map.set(box.id, box);
  persist(map);
}

export function removeSandbox(ownerId: string, id: string): boolean {
  const map = ensureLoaded();
  const box = map.get(id);
  if (!box || box.ownerId !== ownerId) return false;
  map.delete(id);
  persist(map);
  return true;
}

export function countOwned(ownerId: string): number {
  let count = 0;
  for (const box of ensureLoaded().values()) {
    if (box.ownerId === ownerId) count++;
  }
  return count;
}

const pendingCreates = new Map<string, number>();

/**
 * Claims one of the owner's sandbox slots before the (slow) create call, so
 * concurrent requests cannot all pass the cap check. Call the returned
 * function once the sandbox is saved or creation failed.
 */
export function reserveSlot(ownerId: string): () => void {
  const pending = pendingCreates.get(ownerId) ?? 0;
  if (countOwned(ownerId) + pending >= maxSandboxes()) {
    throw limitReached(
      `Sandbox limit reached (${maxSandboxes()}). Kill one before creating another.`,
    );
  }
  pendingCreates.set(ownerId, pending + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (pendingCreates.get(ownerId) ?? 1) - 1;
    if (left <= 0) pendingCreates.delete(ownerId);
    else pendingCreates.set(ownerId, left);
  };
}
