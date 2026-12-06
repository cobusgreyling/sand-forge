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

## Scripts

```bash
npm run dev
npm run build
npm test
npm run lint
```

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — auth, ownership, bridge, streaming
- Hugging Face Sandboxes guide: https://huggingface.co/docs/huggingface_hub/guides/sandbox

## License

MIT
