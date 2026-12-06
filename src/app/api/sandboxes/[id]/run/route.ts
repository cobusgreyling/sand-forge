import { withAuth, json, errorJson, ownerKey } from "@/lib/api";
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
    const body = (await request.json()) as {
      code?: string;
      language?: "python" | "bash";
      filename?: string;
      stream?: boolean;
    };

    if (body.code == null) {
      return errorJson(
        "Provide code to run. Arbitrary shell cmd is not available on the public API.",
        400,
      );
    }

    const language = body.language ?? "python";
    if (language !== "python" && language !== "bash") {
      return errorJson("language must be python or bash", 400);
    }
    if (body.code.length > 200_000) {
      return errorJson("Code too large (200KB max).", 400);
    }

    const stream =
      body.stream === true ||
      new URL(request.url).searchParams.get("stream") === "1";

    if (!stream) {
      const { result, path } = await runCodeInSandbox(
        ownerKey(auth.user),
        id,
        language,
        body.code,
        body.filename,
      );
      return json({ result, path });
    }

    const encoder = new TextEncoder();
    const owner = ownerKey(auth.user);
    const readable = new ReadableStream({
      async start(controller) {
        try {
          for await (const ev of streamCodeInSandbox(
            owner,
            id,
            language,
            body.code!,
            body.filename,
          )) {
            controller.enqueue(
              encoder.encode(`${JSON.stringify(ev)}\n`),
            );
          }
        } catch (error) {
          controller.enqueue(
            encoder.encode(
              `${JSON.stringify({
                event: "error",
                data:
                  error instanceof Error ? error.message : "Stream failed",
              })}\n`,
            ),
          );
        } finally {
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return errorJson(
      error instanceof Error ? error.message : "Run failed",
      500,
    );
  }
}
