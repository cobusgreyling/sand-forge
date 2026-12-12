import { withAuth, json, errorJson, routeError, readJson, ownerKey } from "@/lib/api";
import { listFiles, readFile, writeFile } from "@/lib/sandbox/service";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const auth = await withAuth(request, { csrf: false });
  if (auth instanceof Response) return auth;
  try {
    const { id } = await params;
    const url = new URL(request.url);
    const path = url.searchParams.get("path") || ".";
    const read = url.searchParams.get("read");
    if (read) {
      const content = await readFile(ownerKey(auth.user), id, read);
      return json({ path: read, content });
    }
    const entries = await listFiles(ownerKey(auth.user), id, path);
    return json({ path, entries });
  } catch (error) {
    return routeError(error);
  }
}

export async function PUT(request: Request, { params }: Params) {
  const auth = await withAuth(request);
  if (auth instanceof Response) return auth;
  try {
    const { id } = await params;
    const body = await readJson<{ path: string; content: string }>(request);
    if (!body.path || typeof body.content !== "string") {
      return errorJson("path and content required", 400, "bad_request");
    }
    await writeFile(ownerKey(auth.user), id, body.path, body.content);
    return json({ ok: true, path: body.path });
  } catch (error) {
    return routeError(error);
  }
}
