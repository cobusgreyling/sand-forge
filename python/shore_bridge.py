#!/usr/bin/env python3
"""JSON bridge between Shore (Next.js) and huggingface_hub.Sandbox."""

from __future__ import annotations

import json
import os
import sys
import traceback
from typing import Any

os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

MAX_STDOUT_BYTES = 10 * 1024 * 1024
MAX_STDERR_BYTES = 64 * 1024


def _clip_text(text: str, limit: int) -> str:
    raw = (text or "").encode("utf-8")
    if len(raw) <= limit:
        return text or ""
    return raw[:limit].decode("utf-8", "ignore")


def _ok(payload: dict[str, Any]) -> None:
    print(json.dumps({"ok": True, **payload}), flush=True)


def _err(message: str, *, code: str = "error") -> None:
    print(json.dumps({"ok": False, "error": message, "code": code}), flush=True)


def _event(event: str, **payload: Any) -> None:
    print(json.dumps({"event": event, **payload}), flush=True)


def _require_token() -> str:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    if not token:
        raise RuntimeError(
            "HF_TOKEN is not set. Add it as an app secret to use live Hugging Face Sandboxes."
        )
    return token


def cmd_status(_: dict[str, Any]) -> None:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    try:
        from huggingface_hub import Sandbox  # noqa: F401

        hub_ok = True
    except Exception as exc:  # pragma: no cover
        hub_ok = False
        _err(f"huggingface_hub import failed: {exc}", code="import")
        return

    _ok(
        {
            "mode": "live" if token else "mock",
            "has_token": bool(token),
            "hub_ok": hub_ok,
            "message": (
                "Live Hugging Face Sandboxes ready."
                if token
                else "No HF_TOKEN — Shore will use the local mock runtime."
            ),
        }
    )


def cmd_create(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox

    token = _require_token()
    image = req.get("image") or "python:3.12"
    flavor = req.get("flavor") or "cpu-basic"
    idle_timeout = req.get("idle_timeout", 600)
    labels = req.get("labels") or {"shore": "1"}

    sbx = Sandbox.create(
        image=image,
        flavor=flavor,
        idle_timeout=idle_timeout,
        labels=labels,
        token=token,
        start_timeout=float(req.get("start_timeout", 120)),
    )
    _ok(
        {
            "sandbox": {
                "id": sbx.id,
                "image": image,
                "flavor": flavor,
                "mode": "live",
                "idle_timeout": idle_timeout,
            }
        }
    )


def cmd_run(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox
    from huggingface_hub.errors import SandboxCommandError

    token = _require_token()
    sandbox_id = req["id"]
    timeout = req.get("timeout", 60)
    stream = bool(req.get("stream"))

    # Prefer argv list (no shell). Fall back to string only when explicitly requested.
    argv = req.get("argv")
    cmd = req.get("cmd")
    if argv is not None:
        if not isinstance(argv, list) or not all(isinstance(x, str) for x in argv):
            raise ValueError("argv must be a list of strings")
        run_cmd: Any = argv
        shell = False
    elif isinstance(cmd, str) and cmd.strip():
        # Legacy path — kept for bridge internals; Shore public API does not expose shell cmd.
        run_cmd = cmd
        shell = True
    else:
        raise ValueError("Provide argv (preferred) or cmd")

    sbx = Sandbox.connect(sandbox_id, token=token)

    stdout_buf: list[str] = []
    stderr_buf: list[str] = []
    stdout_bytes = 0
    stderr_bytes = 0

    def _take(chunk: str, used: int, limit: int) -> tuple[str, int]:
        raw = chunk.encode("utf-8")
        room = limit - used
        if room <= 0:
            return "", used
        if len(raw) > room:
            chunk = raw[:room].decode("utf-8", "ignore")
            return chunk, limit
        return chunk, used + len(raw)

    def on_stdout(chunk: str) -> None:
        nonlocal stdout_bytes
        kept, stdout_bytes = _take(chunk, stdout_bytes, MAX_STDOUT_BYTES)
        if not kept:
            return
        stdout_buf.append(kept)
        if stream:
            _event("stdout", data=kept)

    def on_stderr(chunk: str) -> None:
        nonlocal stderr_bytes
        kept, stderr_bytes = _take(chunk, stderr_bytes, MAX_STDERR_BYTES)
        if not kept:
            return
        stderr_buf.append(kept)
        if stream:
            _event("stderr", data=kept)

    try:
        result = sbx.run(
            run_cmd,
            timeout=timeout,
            check=False,
            shell=shell,
            on_stdout=on_stdout if stream else None,
            on_stderr=on_stderr if stream else None,
        )
        payload = {
            "exit_code": result.exit_code,
            "stdout": _clip_text(result.stdout or "".join(stdout_buf), MAX_STDOUT_BYTES),
            "stderr": _clip_text(result.stderr or "".join(stderr_buf), MAX_STDERR_BYTES),
        }
        if stream:
            _event("done", **payload)
        else:
            _ok(payload)
    except SandboxCommandError as exc:
        payload = {
            "exit_code": getattr(exc, "exit_code", 1) or 1,
            "stdout": _clip_text(
                getattr(exc, "stdout", "") or "".join(stdout_buf),
                MAX_STDOUT_BYTES,
            ),
            "stderr": _clip_text(
                getattr(exc, "stderr", "") or str(exc),
                MAX_STDERR_BYTES,
            ),
        }
        if stream:
            _event("done", **payload)
        else:
            _ok(payload)


def cmd_write(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox

    token = _require_token()
    sbx = Sandbox.connect(req["id"], token=token)
    path = req["path"]
    content = req.get("content", "")
    sbx.files.write(path, content)
    _ok({"path": path, "bytes": len(content.encode("utf-8"))})


def cmd_read(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox

    token = _require_token()
    sbx = Sandbox.connect(req["id"], token=token)
    path = req["path"]
    text = sbx.files.read_text(path)
    _ok({"path": path, "content": text})


def cmd_ls(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox

    token = _require_token()
    sbx = Sandbox.connect(req["id"], token=token)
    path = req.get("path") or "/"
    entries = []
    for item in sbx.files.list(path):
        entries.append(
            {
                "name": getattr(item, "name", str(item)),
                "path": getattr(item, "path", getattr(item, "name", "")),
                "type": getattr(item, "type", "file"),
                "size": getattr(item, "size", None),
            }
        )
    _ok({"path": path, "entries": entries})


def cmd_kill(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox

    token = _require_token()
    sbx = Sandbox.connect(req["id"], token=token)
    sbx.kill()
    _ok({"id": req["id"], "killed": True})


def cmd_connect(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox

    token = _require_token()
    sbx = Sandbox.connect(req["id"], token=token)
    _ok({"sandbox": {"id": sbx.id, "mode": "live"}})


COMMANDS = {
    "status": cmd_status,
    "create": cmd_create,
    "run": cmd_run,
    "write": cmd_write,
    "read": cmd_read,
    "ls": cmd_ls,
    "kill": cmd_kill,
    "connect": cmd_connect,
}


def main() -> int:
    raw = sys.stdin.read()
    if not raw.strip():
        _err("Empty request", code="bad_request")
        return 2

    try:
        req = json.loads(raw)
    except json.JSONDecodeError as exc:
        _err(f"Invalid JSON: {exc}", code="bad_request")
        return 2

    op = req.get("op")
    handler = COMMANDS.get(op)
    if not handler:
        _err(f"Unknown op: {op}", code="bad_request")
        return 2

    try:
        handler(req)
        return 0
    except Exception as exc:
        _err(f"{exc}\n{traceback.format_exc()}", code="runtime")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
