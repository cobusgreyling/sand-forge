import { NextResponse } from "next/server";
import { runCodeInSandbox, runShellInSandbox } from "@/lib/sandbox/service";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = (await request.json()) as {
      cmd?: string;
      code?: string;
      language?: "python" | "bash";
      filename?: string;
    };

    if (body.code != null) {
      const language = body.language ?? "python";
      if (language !== "python" && language !== "bash") {
        return NextResponse.json(
          { error: "language must be python or bash" },
          { status: 400 },
        );
      }
      if (body.code.length > 200_000) {
        return NextResponse.json(
          { error: "Code too large (200KB max)." },
          { status: 400 },
        );
      }
      const { result, path } = await runCodeInSandbox(
        id,
        language,
        body.code,
        body.filename,
      );
      return NextResponse.json({ result, path });
    }

    if (!body.cmd?.trim()) {
      return NextResponse.json(
        { error: "Provide code (or cmd in live mode) to run." },
        { status: 400 },
      );
    }

    if (body.cmd.length > 8_000) {
      return NextResponse.json(
        { error: "Command too long." },
        { status: 400 },
      );
    }

    const result = await runShellInSandbox(id, body.cmd);
    return NextResponse.json({ result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Run failed" },
      { status: 500 },
    );
  }
}
