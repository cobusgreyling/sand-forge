import { withAuth, json, errorJson, routeError, readJson, ownerKey } from "@/lib/api";
import { ShoreError } from "@/lib/errors";
import {
  runCodeInSandbox,
  streamCodeInSandbox,
} from "@/lib/sandbox/service";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const auth = await withAuth(request);
  if (auth instanceof Response) return auth;

  try {
    const { id } = await params;
    const body = await readJson<{
      code: string;
      language: "python" | "bash";
      filename: string;
      stream: boolean;
    }>(request);

    if (typeof body.code !== "string") {
      return errorJson(
        "Provide code to run. Arbitrary shell cmd is not available on the public API.",
        400,
        "bad_request",
      );
    }
    const code = body.code;

    const language = body.language ?? "python";
    if (language !== "python" && language !== "bash") {
      return errorJson("language must be python or bash", 400, "bad_request");
    }
    if (code.length > 200_000) {
      return errorJson("Code too large (200KB max).", 413, "payload_too_large");
    }

    const stream =
      body.stream === true ||
      new URL(request.url).searchParams.get("stream") === "1";

    if (!stream) {
      const { result, path } = await runCodeInSandbox(
        ownerKey(auth.user),
        id,
        language,
        code,
        body.filename,
      );
      return json({ result, path });
    }

    const encoder = new TextEncoder();
    const owner = ownerKey(auth.user);
    const abort = new AbortController();
    const stop = () => abort.abort();
    request.signal.addEventListener("abort", stop, { once: true });
    const readable = new ReadableStream({
      async start(controller) {
        try {
          for await (const ev of streamCodeInSandbox(
            owner,
            id,
            language,
            code,
            body.filename,
            abort.signal,
          )) {
            if (abort.signal.aborted) break;
            controller.enqueue(
              encoder.encode(`${JSON.stringify(ev)}\n`),
            );
          }
        } catch (error) {
          if (abort.signal.aborted) return;
          const message =
            error instanceof ShoreError ? error.message : "Stream failed";
          if (!(error instanceof ShoreError)) {
            console.error("[shore] stream error:", error);
          }
          controller.enqueue(
            encoder.encode(
              `${JSON.stringify({ event: "error", data: message })}\n`,
            ),
          );
        } finally {
          request.signal.removeEventListener("abort", stop);
          controller.close();
        }
      },
      cancel() {
        stop();
      },
    });

    return new Response(readable, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return routeError(error);
  }
}
