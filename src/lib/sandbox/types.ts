export type SandboxMode = "mock" | "live";

export type ShoreSandbox = {
  id: string;
  image: string;
  flavor: string;
  mode: SandboxMode;
  createdAt: string;
  label?: string;
  idleTimeout?: number | string | null;
  ownerId: string;
};

export type RunResult = {
  exit_code: number;
  stdout: string;
  stderr: string;
};

export type ShoreStatus = {
  mode: SandboxMode;
  has_token: boolean;
  hub_ok: boolean;
  message: string;
  max_sandboxes: number;
  images: string[];
  flavors: string[];
};

export type TerminalLine = {
  id: string;
  kind: "system" | "command" | "stdout" | "stderr" | "meta";
  text: string;
  at: string;
};

export type FileEntry = {
  name: string;
  path: string;
  type: "file" | "dir";
  size?: number;
};

export const ALLOWED_IMAGES = [
  "python:3.12",
  "python:3.11",
  "node:22",
  "ubuntu:24.04",
] as const;

export const ALLOWED_FLAVORS = [
  "cpu-basic",
  "cpu-upgrade",
  "t4-small",
  "a10g-small",
] as const;

export const DEFAULT_MAX_SANDBOXES = 3;
