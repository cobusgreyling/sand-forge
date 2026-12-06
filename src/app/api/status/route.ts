import { NextResponse } from "next/server";
import { getStatus } from "@/lib/sandbox/service";


export async function GET() {
  try {
    const status = await getStatus();
    return NextResponse.json(status);
  } catch (error) {
    return NextResponse.json(
      {
        mode: "mock",
        has_token: false,
        hub_ok: false,
        message: error instanceof Error ? error.message : "Status failed",
      },
      { status: 500 },
    );
  }
}
