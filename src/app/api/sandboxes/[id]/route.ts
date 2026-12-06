import { NextResponse } from "next/server";
import { killSandbox } from "@/lib/sandbox/service";


type Params = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { id } = await params;
    await killSandbox(id);
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Kill failed" },
      { status: 500 },
    );
  }
}
