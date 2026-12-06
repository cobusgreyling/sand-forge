"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  ShoreSandbox,
  ShoreStatus,
  TerminalLine,
} from "@/lib/sandbox/types";
import { SAMPLE_SNIPPETS } from "@/lib/sandbox/snippets";

function lineId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function pushLine(
  setLines: React.Dispatch<React.SetStateAction<TerminalLine[]>>,
  kind: TerminalLine["kind"],
  text: string,
) {
  setLines((prev) => [
    ...prev,
    { id: lineId(), kind, text, at: new Date().toISOString() },
  ]);
}

export function ShoreStudio() {
  const [status, setStatus] = useState<ShoreStatus | null>(null);
  const [sandboxes, setSandboxes] = useState<ShoreSandbox[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [code, setCode] = useState<string>(SAMPLE_SNIPPETS[0].code);
  const [language, setLanguage] = useState<"python" | "bash">("python");
  const [snippetId, setSnippetId] = useState<string>(SAMPLE_SNIPPETS[0].id);
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);
  const booted = useRef(false);

  const active = useMemo(
    () => sandboxes.find((s) => s.id === activeId) ?? null,
    [sandboxes, activeId],
  );

  async function refresh() {
    const [statusRes, listRes] = await Promise.all([
      fetch("/api/status"),
      fetch("/api/sandboxes"),
    ]);
    const statusJson = (await statusRes.json()) as ShoreStatus;
    const listJson = (await listRes.json()) as { sandboxes: ShoreSandbox[] };
    setStatus(statusJson);
    setSandboxes(listJson.sandboxes ?? []);
    setActiveId((prev) => {
      if (prev && listJson.sandboxes.some((s) => s.id === prev)) return prev;
      return listJson.sandboxes[0]?.id ?? null;
    });
  }

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    startTransition(() => {
      void refresh()
        .then(() => {
          pushLine(
            setLines,
            "system",
            "Shore ready. Create a sandbox, then run a snippet.",
          );
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : "Failed to load");
        });
    });
  }, []);

  useEffect(() => {
    scroller.current?.scrollTo({
      top: scroller.current.scrollHeight,
      behavior: "smooth",
    });
  }, [lines]);

  async function createBox() {
    setError(null);
    setBusy("create");
    pushLine(setLines, "meta", "Creating sandbox…");
    try {
      const res = await fetch("/api/sandboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: "python:3.12",
          flavor: "cpu-basic",
          label: "shore-studio",
        }),
      });
      const json = (await res.json()) as {
        sandbox?: ShoreSandbox;
        error?: string;
      };
      if (!res.ok || !json.sandbox) {
        throw new Error(json.error || "Create failed");
      }
      setSandboxes((prev) => [json.sandbox!, ...prev]);
      setActiveId(json.sandbox.id);
      pushLine(
        setLines,
        "system",
        `Sandbox ${json.sandbox.id} ready (${json.sandbox.mode}).`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Create failed";
      setError(message);
      pushLine(setLines, "stderr", message);
    } finally {
      setBusy(null);
    }
  }

  async function runCode() {
    if (!activeId) {
      setError("Create a sandbox first.");
      return;
    }
    setError(null);
    setBusy("run");
    pushLine(setLines, "command", `$ run ${language}`);
    try {
      const res = await fetch(`/api/sandboxes/${activeId}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, language }),
      });
      const json = (await res.json()) as {
        result?: { exit_code: number; stdout: string; stderr: string };
        error?: string;
      };
      if (!res.ok || !json.result) {
        throw new Error(json.error || "Run failed");
      }
      if (json.result.stdout) {
        pushLine(setLines, "stdout", json.result.stdout.replace(/\n$/, ""));
      }
      if (json.result.stderr) {
        pushLine(setLines, "stderr", json.result.stderr.replace(/\n$/, ""));
      }
      pushLine(
        setLines,
        "meta",
        `exit ${json.result.exit_code}`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Run failed";
      setError(message);
      pushLine(setLines, "stderr", message);
    } finally {
      setBusy(null);
    }
  }

  async function killBox(id: string) {
    setBusy(`kill:${id}`);
    try {
      const res = await fetch(`/api/sandboxes/${id}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Kill failed");
      setSandboxes((prev) => prev.filter((s) => s.id !== id));
      if (activeId === id) setActiveId(null);
      pushLine(setLines, "system", `Killed ${id}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Kill failed";
      setError(message);
      pushLine(setLines, "stderr", message);
    } finally {
      setBusy(null);
    }
  }

  function applySnippet(id: string) {
    const snippet = SAMPLE_SNIPPETS.find((s) => s.id === id);
    if (!snippet) return;
    setSnippetId(id);
    setLanguage(snippet.language);
    setCode(snippet.code);
  }

  return (
    <div className="shore-shell relative flex min-h-full flex-1 flex-col">
      <div className="shore-aurora pointer-events-none absolute inset-0" aria-hidden />
      <div className="shore-grain pointer-events-none absolute inset-0" aria-hidden />

      <header className="relative z-10 flex flex-col gap-6 px-5 pb-2 pt-8 sm:px-8 lg:px-12">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="shore-brand-in">
            <p className="font-display text-[clamp(2.75rem,8vw,5.5rem)] leading-[0.9] tracking-tight text-[var(--shore-ink)]">
              Shore
            </p>
            <p className="mt-3 max-w-xl text-base text-[var(--shore-ink-soft)] sm:text-lg">
              A long-term studio for Hugging Face Sandboxes — spin up an
              isolated box, run untrusted or AI-written code, keep the laptop
              clean.
            </p>
          </div>
          <div className="shore-fade-in flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className="rounded-md border border-[var(--shore-line)] bg-[var(--shore-panel)] px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--shore-ink-soft)]"
            >
              {status?.mode ?? (pending ? "…" : "—")} mode
            </Badge>
            <Badge
              variant="secondary"
              className="rounded-md border border-[var(--shore-line)] bg-[var(--shore-panel)] px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--shore-ink-soft)]"
            >
              {status?.has_token ? "HF token bound" : "mock fallback"}
            </Badge>
          </div>
        </div>
        {status?.message ? (
          <p className="shore-fade-in max-w-2xl font-mono text-xs text-[var(--shore-ink-mute)]">
            {status.message}
          </p>
        ) : null}
      </header>

      <main className="relative z-10 grid flex-1 gap-0 px-5 pb-8 pt-6 sm:px-8 lg:grid-cols-[minmax(220px,280px)_minmax(0,1fr)] lg:gap-0 lg:px-12">
        <aside className="shore-panel-in border-y border-[var(--shore-line)] bg-[var(--shore-panel)]/80 p-4 backdrop-blur-sm lg:border-r lg:border-y-0 lg:pr-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--shore-ink-mute)]">
              Sandboxes
            </h2>
            <Button
              size="sm"
              onClick={() => void createBox()}
              disabled={busy === "create"}
              className="bg-[var(--shore-teal)] text-[var(--shore-foam)] hover:bg-[var(--shore-teal-deep)]"
            >
              {busy === "create" ? "Booting…" : "New box"}
            </Button>
          </div>

          {sandboxes.length === 0 ? (
            <p className="text-sm leading-relaxed text-[var(--shore-ink-soft)]">
              No sandboxes yet. Create one to run snippets against a clean
              Python image.
            </p>
          ) : (
            <ul className="space-y-1">
              {sandboxes.map((box) => {
                const selected = box.id === activeId;
                return (
                  <li key={box.id}>
                    <button
                      type="button"
                      onClick={() => setActiveId(box.id)}
                      className={`group flex w-full items-start justify-between gap-2 rounded-md px-2.5 py-2 text-left transition ${
                        selected
                          ? "bg-[var(--shore-teal)]/12 text-[var(--shore-ink)]"
                          : "text-[var(--shore-ink-soft)] hover:bg-[var(--shore-sand-deep)]/40"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-xs">
                          {box.id}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-[var(--shore-ink-mute)]">
                          {box.image} · {box.mode}
                        </span>
                      </span>
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          void killBox(box.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            void killBox(box.id);
                          }
                        }}
                        className="font-mono text-[10px] uppercase tracking-wider text-[var(--shore-ink-mute)] opacity-0 transition group-hover:opacity-100"
                      >
                        {busy === `kill:${box.id}` ? "…" : "kill"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <section className="shore-panel-in flex min-h-[70vh] flex-col border-[var(--shore-line)] bg-[var(--shore-panel)]/55 backdrop-blur-sm lg:border-l-0">
          <div className="flex flex-wrap items-center gap-3 border-b border-[var(--shore-line)] px-4 py-3">
            <label className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--shore-ink-mute)]">
              Snippet
            </label>
            <Select
              value={snippetId}
              onValueChange={(v) => {
                if (v) applySnippet(v);
              }}
            >
              <SelectTrigger className="h-8 w-[min(100%,240px)] border-[var(--shore-line)] bg-transparent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SAMPLE_SNIPPETS.map((snippet) => (
                  <SelectItem key={snippet.id} value={snippet.id}>
                    {snippet.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={language}
              onValueChange={(v) => {
                if (v === "python" || v === "bash") setLanguage(v);
              }}
            >
              <SelectTrigger className="h-8 w-[120px] border-[var(--shore-line)] bg-transparent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="python">python</SelectItem>
                <SelectItem value="bash">bash</SelectItem>
              </SelectContent>
            </Select>
            <div className="ml-auto flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="border-[var(--shore-line)]"
                onClick={() => setLines([])}
              >
                Clear
              </Button>
              <Button
                size="sm"
                onClick={() => void runCode()}
                disabled={!active || busy === "run"}
                className="bg-[var(--shore-ink)] text-[var(--shore-foam)] hover:bg-[var(--shore-teal-deep)]"
              >
                {busy === "run" ? "Running…" : "Run"}
              </Button>
            </div>
          </div>

          <div className="grid flex-1 lg:grid-rows-[minmax(180px,1fr)_minmax(220px,1.1fr)]">
            <Textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              className="min-h-[180px] resize-none rounded-none border-0 border-b border-[var(--shore-line)] bg-transparent px-4 py-3 font-mono text-[13px] leading-relaxed text-[var(--shore-ink)] shadow-none focus-visible:ring-0"
              placeholder="Write code to execute in the active sandbox…"
            />

            <div
              ref={scroller}
              className="min-h-[220px] overflow-auto bg-[var(--shore-terminal)] px-4 py-3 font-mono text-[12.5px] leading-relaxed text-[var(--shore-foam)]"
            >
              {lines.length === 0 ? (
                <p className="text-[var(--shore-foam)]/45">
                  Output appears here.
                  <span className="shore-cursor ml-1 inline-block h-3.5 w-1.5 align-middle bg-[var(--shore-seafoam)]" />
                </p>
              ) : (
                lines.map((line) => (
                  <pre
                    key={line.id}
                    className={`whitespace-pre-wrap break-words ${
                      line.kind === "stderr"
                        ? "text-[#ffb4a2]"
                        : line.kind === "command"
                          ? "text-[var(--shore-seafoam)]"
                          : line.kind === "meta"
                            ? "text-[var(--shore-foam)]/45"
                            : line.kind === "system"
                              ? "text-[#9ad7ff]"
                              : "text-[var(--shore-foam)]"
                    }`}
                  >
                    {line.text}
                  </pre>
                ))
              )}
            </div>
          </div>

          {error ? (
            <p className="border-t border-[var(--shore-line)] px-4 py-2 text-sm text-[#9b2c2c]">
              {error}
            </p>
          ) : active ? (
            <p className="border-t border-[var(--shore-line)] px-4 py-2 font-mono text-[11px] text-[var(--shore-ink-mute)]">
              Active {active.id} · {active.flavor} · started{" "}
              {new Date(active.createdAt).toLocaleString("en-ZA", {
                timeZone: "Africa/Johannesburg",
              })}{" "}
              (Africa/Johannesburg)
            </p>
          ) : (
            <p className="border-t border-[var(--shore-line)] px-4 py-2 font-mono text-[11px] text-[var(--shore-ink-mute)]">
              Create a sandbox to begin.
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
