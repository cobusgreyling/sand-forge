import { withAuth, json } from "@/lib/api";
import { SAMPLE_SNIPPETS } from "@/lib/sandbox/service";

export async function GET(request: Request) {
  const auth = await withAuth(request, { csrf: false });
  if (auth instanceof Response) return auth;
  return json({ snippets: SAMPLE_SNIPPETS });
}
