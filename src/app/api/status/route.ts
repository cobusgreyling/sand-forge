import { withAuth, json, errorJson } from "@/lib/api";
import { getStatus } from "@/lib/sandbox/service";

export async function GET(request: Request) {
  const auth = await withAuth(request, { csrf: false });
  if (auth instanceof Response) return auth;
  try {
    const status = await getStatus();
    return json(status);
  } catch (error) {
    return errorJson(
      error instanceof Error ? error.message : "Status failed",
      500,
    );
  }
}
