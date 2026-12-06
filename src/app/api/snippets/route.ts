import { NextResponse } from "next/server";
import { SAMPLE_SNIPPETS } from "@/lib/sandbox/service";

export async function GET() {
  return NextResponse.json({ snippets: SAMPLE_SNIPPETS });
}
