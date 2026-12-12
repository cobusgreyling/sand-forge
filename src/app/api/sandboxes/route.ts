import { withAuth, json, routeError, readJson, ownerKey } from "@/lib/api";
import { createSandbox, listSandboxes } from "@/lib/sandbox/service";

export async function GET(request: Request) {
  const auth = await withAuth(request, { csrf: false });
  if (auth instanceof Response) return auth;
  try {
    const sandboxes = await listSandboxes(ownerKey(auth.user));
    return json({ sandboxes });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request) {
  const auth = await withAuth(request);
  if (auth instanceof Response) return auth;
  try {
    const body = await readJson<{
      image: string;
      flavor: string;
      label: string;
      idleTimeout: number | string | null;
    }>(request, { optional: true });
    const sandbox = await createSandbox(ownerKey(auth.user), body);
    return json({ sandbox }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}
