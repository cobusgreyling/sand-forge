# Shore architecture

Shore is a Next.js App Router studio over [Hugging Face Sandboxes](https://huggingface.co/docs/huggingface_hub/guides/sandbox).

```
Browser (Shore Studio)
    │  session + CSRF cookie
    ▼
Next.js route handlers  ── requireIdentity (Cursor private/team gate)
    │
    ├─ registry (.data/sandboxes.json)  ownerId-scoped metadata
    ├─ mock store (tmpdir)              simulated runs when no HF_TOKEN
    └─ python/shore_bridge.py           huggingface_hub.Sandbox
              │
              ▼
         HF Jobs / Sandbox VMs
```

## Auth and ownership

- Every sandbox API requires a verified Cursor identity (`cursor/identity.ts`).
- Mutating requests also require a CSRF token from `GET /api/session`.
- Sandboxes are persisted with `ownerId = identity.sub`. List/run/kill/files only succeed for the owner.
- Per-user cap: `SHORE_MAX_SANDBOXES` (default 3).

## Live vs mock

- `HF_TOKEN` present → live `Sandbox.create` / `connect` / `run` / `files.*`.
- Otherwise → mock IDs (`mock-…`) with simulated snippet output. Mock never executes visitor code on the host.

## Public run surface

- `POST /api/sandboxes/:id/run` accepts **code only** (python/bash), optional NDJSON stream.
- Arbitrary shell `cmd` is not exposed on the public API.
- Live execution uses argv lists (`python3 /app/main.py`), not `/bin/sh -c`.

## Agent tool

`POST /api/agent/tool` with `{ action, ... }`:

`status | list | create | write | run | read | ls | kill`

Same auth/CSRF/ownership rules as the studio.

## Bridge

`python/shore_bridge.py` is a one-shot JSON stdin/stdout process. Streaming runs emit NDJSON events (`stdout` / `stderr` / `done`) before exit.
