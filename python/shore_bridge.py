#!/usr/bin/env python3
"""JSON bridge between Shore (Next.js) and huggingface_hub.Sandbox."""

from __future__ import annotations

import json
import os
import sys
import traceback
from typing import Any

# Keep the HF token out of sandbox workloads unless the caller opts in.
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")


def _ok(payload: dict[str, Any]) -> None:
    print(json.dumps({"ok": True, **payload}), flush=True)


def _err(message: str, *, code: str = "error") -> None:
    print(json.dumps({"ok": False, "error": message, "code": code}), flush=True)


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
            }
        }
    )


def cmd_run(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox
    from huggingface_hub.errors import SandboxCommandError

    token = _require_token()
    sandbox_id = req["id"]
    command = req["cmd"]
    timeout = req.get("timeout", 60)

    sbx = Sandbox.connect(sandbox_id, token=token)
    try:
        result = sbx.run(command, timeout=timeout, check=False, shell=True)
        _ok(
            {
                "exit_code": result.exit_code,
                "stdout": result.stdout or "",
                "stderr": result.stderr or "",
            }
        )
    except SandboxCommandError as exc:
        _ok(
            {
                "exit_code": getattr(exc, "exit_code", 1) or 1,
                "stdout": getattr(exc, "stdout", "") or "",
                "stderr": getattr(exc, "stderr", "") or str(exc),
            }
        )


def cmd_write(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox

    token = _require_token()
    sbx = Sandbox.connect(req["id"], token=token)
    path = req["path"]
    content = req.get("content", "")
    sbx.files.write(path, content)
    _ok({"path": path, "bytes": len(content.encode("utf-8"))})


def cmd_kill(req: dict[str, Any]) -> None:
    from huggingface_hub import Sandbox

    token = _require_token()
    sbx = Sandbox.connect(req["id"], token=token)
    sbx.kill()
    _ok({"id": req["id"], "killed": True})


COMMANDS = {
    "status": cmd_status,
    "create": cmd_create,
    "run": cmd_run,
    "write": cmd_write,
    "kill": cmd_kill,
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
