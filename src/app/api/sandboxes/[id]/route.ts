import { withAuth, json, routeError, ownerKey } from "@/lib/api";
import { killSandbox, requireOwnedSandbox } from "@/lib/sandbox/service";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const auth = await withAuth(request, { csrf: false });
  if (auth instanceof Response) return auth;
  try {
    const { id } = await params;
    const sandbox = await requireOwnedSandbox(ownerKey(auth.user), id);
    return json({ sandbox });
  } catch (error) {
    return routeError(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const auth = await withAuth(request);
  if (auth instanceof Response) return auth;
  try {
    const { id } = await params;
    await killSandbox(ownerKey(auth.user), id);
    return json({ ok: true, id });
  } catch (error) {
    return routeError(error);
  }
}
