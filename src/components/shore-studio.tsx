"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  FileEntry,
  ShoreSandbox,
  ShoreStatus,
  TerminalLine,
} from "@/lib/sandbox/types";
import { SAMPLE_SNIPPETS } from "@/lib/sandbox/snippets";

type Session = {
  user: { id: string; email: string; name: string; kind: string };
  csrfHeader: string;
  csrfToken: string;
};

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
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<ShoreStatus | null>(null);
  const [sandboxes, setSandboxes] = useState<ShoreSandbox[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [code, setCode] = useState<string>(SAMPLE_SNIPPETS[0].code);
  const [language, setLanguage] = useState<"python" | "bash">("python");
  const [snippetId, setSnippetId] = useState<string>(SAMPLE_SNIPPETS[0].id);
  const [image, setImage] = useState("python:3.12");
  const [flavor, setFlavor] = useState("cpu-basic");
  const [idleTimeout, setIdleTimeout] = useState("600");
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [filePath, setFilePath] = useState(".");
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);
  const booted = useRef(false);
  const sessionRef = useRef<Session | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const fileRequest = useRef(0);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const active = useMemo(
    () => sandboxes.find((s) => s.id === activeId) ?? null,
    [sandboxes, activeId],
  );

  function headers(json = true): HeadersInit {
    const h: Record<string, string> = {};
    if (json) h["content-type"] = "application/json";
    const s = sessionRef.current;
    if (s) h[s.csrfHeader] = s.csrfToken;
    return h;
  }

  async function ensureSession(): Promise<Session> {
    const res = await fetch("/api/session", { credentials: "include" });
    if (!res.ok) throw new Error("Sign-in required");
    const data = (await res.json()) as Session;
    sessionRef.current = data;
    setSession(data);
    return data;
  }

  async function refresh() {
    await ensureSession();
    const [statusRes, listRes] = await Promise.all([
      fetch("/api/status", { credentials: "include" }),
      fetch("/api/sandboxes", { credentials: "include" }),
    ]);
    if (!statusRes.ok || !listRes.ok) throw new Error("Failed to load studio");
    const statusJson = (await statusRes.json()) as ShoreStatus;
    const listJson = (await listRes.json()) as { sandboxes: ShoreSandbox[] };
    setStatus(statusJson);
    setSandboxes(listJson.sandboxes ?? []);
    if (statusJson.images?.length && !statusJson.images.includes(image)) {
      setImage(statusJson.images[0]);
    }
    if (statusJson.flavors?.length && !statusJson.flavors.includes(flavor)) {
      setFlavor(statusJson.flavors[0]);
    }
    setActiveId((prev) => {
      if (prev && listJson.sandboxes.some((s) => s.id === prev)) return prev;
      return listJson.sandboxes[0]?.id ?? null;
    });
  }

  async function refreshFiles(id: string, path = filePath) {
    const requestId = ++fileRequest.current;
    const res = await fetch(
      `/api/sandboxes/${id}/files?path=${encodeURIComponent(path)}`,
      { credentials: "include" },
    );
    if (!res.ok || requestId !== fileRequest.current) return;
    if (activeIdRef.current !== id) return;
    const data = (await res.json()) as { entries: FileEntry[] };
    if (requestId !== fileRequest.current || activeIdRef.current !== id) return;
    setFiles(data.entries ?? []);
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
    // Boot once; `booted` guards against StrictMode double-invocation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    fetch(`/api/sandboxes/${activeId}/files?path=${encodeURIComponent(filePath)}`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { entries?: FileEntry[] } | null) => {
        if (!data || controller.signal.aborted) return;
        if (activeIdRef.current !== activeId) return;
        fileRequest.current += 1;
        setFiles(data.entries ?? []);
      })
      .catch(() => {
        // aborted by a newer selection, or a transient network failure
      });
    return () => controller.abort();
  }, [activeId, filePath]);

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
        credentials: "include",
        headers: headers(),
        body: JSON.stringify({
          image,
          flavor,
          idleTimeout: Number(idleTimeout) || 600,
          label: "shore-studio",
        }),
      });
      const json = (await res.json()) as {
        sandbox?: ShoreSandbox;
        error?: string;
      };
      if (!res.ok || !json.sandbox) throw new Error(json.error || "Create failed");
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
      const res = await fetch(`/api/sandboxes/${activeId}/run?stream=1`, {
        method: "POST",
        credentials: "include",
        headers: headers(),
        body: JSON.stringify({ code, language, stream: true }),
      });
      if (!res.ok || !res.body) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error || "Run failed");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split("\n");
        buf = parts.pop() || "";
        for (const line of parts) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line) as {
            event: string;
            data?: string;
            result?: { exit_code: number };
          };
          if (ev.event === "stdout" && ev.data) {
            pushLine(setLines, "stdout", ev.data.replace(/\n$/, ""));
          } else if (ev.event === "stderr" && ev.data) {
            pushLine(setLines, "stderr", ev.data.replace(/\n$/, ""));
          } else if (ev.event === "done" && ev.result) {
            pushLine(setLines, "meta", `exit ${ev.result.exit_code}`);
          } else if (ev.event === "error") {
            pushLine(setLines, "stderr", ev.data || "error");
          }
        }
      }
      if (activeId) void refreshFiles(activeId, filePath);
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
      const res = await fetch(`/api/sandboxes/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: headers(),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Kill failed");
      setSandboxes((prev) => prev.filter((s) => s.id !== id));
      if (activeIdRef.current === id) {
        setActiveId(null);
        setFiles([]);
      }
      pushLine(setLines, "system", `Killed ${id}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Kill failed";
      setError(message);
      pushLine(setLines, "stderr", message);
    } finally {
      setBusy(null);
    }
  }

  async function openFile(entry: FileEntry) {
    const id = activeIdRef.current;
    if (!id || entry.type !== "file") {
      if (entry.type === "dir") setFilePath(entry.path);
      return;
    }
    const requestId = ++fileRequest.current;
    const res = await fetch(
      `/api/sandboxes/${id}/files?read=${encodeURIComponent(entry.path)}`,
      { credentials: "include" },
    );
    if (!res.ok || requestId !== fileRequest.current) return;
    if (activeIdRef.current !== id) return;
    const data = (await res.json()) as { content: string };
    if (requestId !== fileRequest.current || activeIdRef.current !== id) return;
    setCode(data.content);
    setLanguage(entry.name.endsWith(".sh") ? "bash" : "python");
    pushLine(setLines, "meta", `opened ${entry.path}`);
  }

  function applySnippet(id: string) {
    const snippet = SAMPLE_SNIPPETS.find((s) => s.id === id);
    if (!snippet) return;
    setSnippetId(id);
    setLanguage(snippet.language);
    setCode(snippet.code);
  }

  const images = status?.images ?? ["python:3.12"];
  const flavors = status?.flavors ?? ["cpu-basic"];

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
              A long-term studio for Hugging Face Sandboxes — owned boxes,
              streamed runs, files, and an agent tool API.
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
              {session?.user.name || "signed out"}
            </Badge>
          </div>
        </div>
        {status?.message ? (
          <p className="shore-fade-in max-w-3xl font-mono text-xs text-[var(--shore-ink-mute)]">
            {status.message} · max {status.max_sandboxes} boxes / user
          </p>
        ) : null}
      </header>

      <main className="relative z-10 grid flex-1 gap-0 px-5 pb-8 pt-6 sm:px-8 lg:grid-cols-[minmax(220px,260px)_minmax(0,1fr)_minmax(180px,220px)] lg:px-12">
        <aside className="shore-panel-in border-y border-[var(--shore-line)] bg-[var(--shore-panel)]/80 p-4 backdrop-blur-sm lg:border-r lg:border-y-0">
          <div className="mb-3 space-y-2">
            <label className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--shore-ink-mute)]">
              Image
            </label>
            <Select value={image} onValueChange={(v) => v && setImage(v)}>
              <SelectTrigger className="h-8 w-full border-[var(--shore-line)] bg-transparent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {images.map((img) => (
                  <SelectItem key={img} value={img}>
                    {img}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--shore-ink-mute)]">
              Flavor
            </label>
            <Select value={flavor} onValueChange={(v) => v && setFlavor(v)}>
              <SelectTrigger className="h-8 w-full border-[var(--shore-line)] bg-transparent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {flavors.map((f) => (
                  <SelectItem key={f} value={f}>
                    {f}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--shore-ink-mute)]">
              Idle timeout (s)
            </label>
            <Input
              value={idleTimeout}
              onChange={(e) => setIdleTimeout(e.target.value)}
              className="h-8 border-[var(--shore-line)] bg-transparent"
            />
          </div>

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
              No sandboxes yet. Create one you own — others cannot see or use it.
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
                          {box.image} · {box.flavor} · {box.mode}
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

        <section className="shore-panel-in flex min-h-[70vh] flex-col border-[var(--shore-line)] bg-[var(--shore-panel)]/55 backdrop-blur-sm">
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
              <SelectTrigger className="h-8 w-[min(100%,220px)] border-[var(--shore-line)] bg-transparent">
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
                  Streamed output appears here.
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
              Active {active.id} · idle {String(active.idleTimeout ?? "—")} ·{" "}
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

        <aside className="shore-panel-in border-y border-[var(--shore-line)] bg-[var(--shore-panel)]/80 p-4 backdrop-blur-sm lg:border-l lg:border-y-0">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--shore-ink-mute)]">
              Files
            </h2>
            <button
              type="button"
              className="font-mono text-[10px] uppercase tracking-wider text-[var(--shore-ink-mute)]"
              onClick={() => activeId && void refreshFiles(activeId, filePath)}
            >
              refresh
            </button>
          </div>
          <Input
            value={filePath}
            onChange={(e) => setFilePath(e.target.value)}
            className="mb-3 h-8 border-[var(--shore-line)] bg-transparent font-mono text-xs"
            placeholder="path"
          />
          {!activeId ? (
            <p className="text-sm text-[var(--shore-ink-soft)]">
              Select a sandbox to browse files.
            </p>
          ) : files.length === 0 ? (
            <p className="text-sm text-[var(--shore-ink-soft)]">Empty.</p>
          ) : (
            <ul className="space-y-1">
              {files.map((entry) => (
                <li key={entry.path}>
                  <button
                    type="button"
                    onClick={() => void openFile(entry)}
                    className="w-full truncate rounded-md px-2 py-1.5 text-left font-mono text-xs text-[var(--shore-ink-soft)] hover:bg-[var(--shore-sand-deep)]/40"
                  >
                    {entry.type === "dir" ? "▸ " : "· "}
                    {entry.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 font-mono text-[10px] leading-relaxed text-[var(--shore-ink-mute)]">
            Agent API: POST /api/agent/tool with actions status, list, create,
            write, run, read, ls, kill.
          </p>
        </aside>
      </main>
    </div>
  );
}
