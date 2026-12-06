export type SandboxMode = "mock" | "live";

export type ShoreSandbox = {
  id: string;
  image: string;
  flavor: string;
  mode: SandboxMode;
  createdAt: string;
  label?: string;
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
};

export type TerminalLine = {
  id: string;
  kind: "system" | "command" | "stdout" | "stderr" | "meta";
  text: string;
  at: string;
};
