# Shore (sand-forge)

A long-term studio for [Hugging Face Sandboxes](https://huggingface.co/docs/huggingface_hub/guides/sandbox).

Create **owned** sandboxes, run Python/bash with **streamed** output, browse **files**, and call a stable **agent tool API**. Without `HF_TOKEN`, Shore stays usable via a safe mock simulation.

## What works without a token

- Sign-in (simulated locally via Cursor app identity)
- Create / list / kill mock sandboxes (per-user, capped)
- Run sample snippets (simulated stdout)
- File list/read/write against the mock workspace
- Agent tool actions against mock boxes

## What needs `HF_TOKEN`

- Real `Sandbox.create` on Hugging Face Jobs
- Real argv execution inside the VM
- Live file listing against `sbx.files.*`
- GPU / non-mock images and flavors you can bill on HF

## Run locally

```bash
npm install
pip install -r requirements.txt
npm run dev
```

Open [http://localhost:4317](http://localhost:4317).

```bash
export HF_TOKEN=hf_...   # optional — enables live sandboxes
npm run dev
```

## Stack

- Next.js (App Router) + TypeScript + Tailwind + shadcn/ui
- Cursor app identity (`cursor/identity.ts`) for private/team publish
- Python bridge (`python/shore_bridge.py`) → `huggingface_hub.Sandbox`
- Persisted ownership registry in `.data/sandboxes.json`

## API

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/session` | identity + CSRF cookie/token |
| `GET` | `/api/status` | mock/live, caps, allowlists |
| `GET`/`POST` | `/api/sandboxes` | list / create (owned) |
| `GET`/`DELETE` | `/api/sandboxes/:id` | get / kill owned |
| `POST` | `/api/sandboxes/:id/run` | code only; `?stream=1` for NDJSON |
| `GET`/`PUT` | `/api/sandboxes/:id/files` | list/read / write |
| `POST` | `/api/agent/tool` | structured agent actions |

Mutating routes require header `x-shore-csrf` matching the session cookie.

### Agent tool example

```bash
# after obtaining CSRF from /api/session (and auth headers on published host)
curl -X POST http://localhost:4317/api/agent/tool \
  -H 'content-type: application/json' \
  -H "x-shore-csrf: $CSRF" \
  -b "shore_csrf=$CSRF" \
  -d '{"action":"create","image":"python:3.12","flavor":"cpu-basic"}'
```

## Configuration

All variables are optional; see [`.env.example`](./.env.example).

| Variable | Default | Purpose |
| --- | --- | --- |
| `HF_TOKEN` / `HUGGING_FACE_HUB_TOKEN` | unset | Enables live Hugging Face Sandboxes (otherwise mock) |
| `SHORE_MAX_SANDBOXES` | `3` | Per-user sandbox cap |
| `SHORE_DATA_DIR` | `./.data` | Location of `sandboxes.json` |
| `SHORE_CONNECT_TTL_MS` | `30000` | How long a live reconnect is trusted before re-checking |
| `SHORE_PYTHON` / `SHORE_BRIDGE_PATH` | `python3` / `python/shore_bridge.py` | Bridge interpreter and script |

Idle timeout on create is an integer from 1 to 86400 seconds (default 600). Streamed bridge output is capped at 10MB, matching non-stream runs.

## Errors

Failures return `{ "error": string, "code": string }` with a meaningful status:
`400 bad_request`, `404 not_found`, `409 limit_reached`, `413 payload_too_large`,
`502 upstream` (Hugging Face / bridge failure), `500 internal`.

## Scripts

```bash
npm run dev
npm run build
npm test
npm run lint        # fails on warnings
npm run typecheck
npm run check       # typecheck + lint + test, same as CI
```

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — auth, ownership, bridge, streaming
- Hugging Face Sandboxes guide: https://huggingface.co/docs/huggingface_hub/guides/sandbox

## License

MIT
