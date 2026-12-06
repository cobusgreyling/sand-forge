import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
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
  return join(process.cwd(), ".data", "sandboxes.json");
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
    } catch {
      // start empty on corrupt file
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
  writeFileSync(path, JSON.stringify(payload, null, 2), "utf8");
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
  return listOwned(ownerId).length;
}
