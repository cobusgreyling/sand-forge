# Shore

A long-term studio for [Hugging Face Sandboxes](https://huggingface.co/docs/huggingface_hub/guides/sandbox) — isolated cloud machines for running untrusted or AI-generated code.

Shore boots a sandbox, lets you run Python or shell snippets with live-looking output, and falls back to a local mock runtime when no Hugging Face token is configured.

## Why this exists

Hugging Face Sandboxes (via `huggingface_hub`) give you Modal/E2B-style boxes on top of Jobs:

```python
from huggingface_hub import Sandbox

with Sandbox.create(image="python:3.12") as sbx:
    print(sbx.run("python -c 'print(40 + 2)'").stdout)
```

Shore wraps that into a durable app surface you can grow — agents, evals, file browsers, pool fan-out — without starting from a blank repo every time.

## Run locally

```bash
npm install
pip install -r requirements.txt
npm run dev
```

Open [http://127.0.0.1:4317](http://127.0.0.1:4317).

### Live sandboxes

Set `HF_TOKEN` (a Hugging Face token with Jobs access). Without it, Shore uses the **mock** runtime: the UI stays fully usable with simulated snippet output. Real execution happens only inside Hugging Face Sandboxes when a token is present.

```bash
export HF_TOKEN=hf_...
npm run dev
```

## Stack

- Next.js (App Router) + TypeScript + Tailwind + shadcn/ui
- Python bridge (`python/shore_bridge.py`) calling `huggingface_hub.Sandbox`
- Mock sandbox store for zero-credential demos

## API sketch

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/status` | mock vs live, token presence |
| `GET`/`POST` | `/api/sandboxes` | list / create |
| `DELETE` | `/api/sandboxes/:id` | kill |
| `POST` | `/api/sandboxes/:id/run` | run `cmd` or `code` |

## Roadmap-shaped next steps

- File browser (`sbx.files.*`)
- Streaming stdout over SSE
- SandboxPool fan-out for evals / RL rollouts
- Agent tool endpoint that returns structured run results
