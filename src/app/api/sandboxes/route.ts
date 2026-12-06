import { NextResponse } from "next/server";
import { createSandbox, listSandboxes } from "@/lib/sandbox/service";


export async function GET() {
  try {
    const sandboxes = await listSandboxes();
    return NextResponse.json({ sandboxes });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "List failed" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      image?: string;
      flavor?: string;
      label?: string;
    };
    const sandbox = await createSandbox({
      image: body.image,
      flavor: body.flavor,
      label: body.label,
    });
    return NextResponse.json({ sandbox }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Create failed" },
      { status: 500 },
    );
  }
}
