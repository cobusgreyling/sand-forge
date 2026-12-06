import {
  mintCsrfToken,
  ownerKey,
  requireCsrf,
  requireUser,
  type ShoreUser,
} from "@/lib/auth";

export async function withAuth(
  request: Request,
  opts: { csrf?: boolean } = {},
): Promise<{ user: ShoreUser } | Response> {
  const user = await requireUser(request);
  if (user instanceof Response) return user;
  if (opts.csrf !== false && request.method !== "GET" && request.method !== "HEAD") {
    const csrf = requireCsrf(request);
    if (csrf) return csrf;
  }
  return { user };
}

export function json(
  data: unknown,
  init: ResponseInit = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  headers.set("cache-control", "private, no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorJson(message: string, status = 500, code?: string) {
  return json({ error: message, ...(code ? { code } : {}) }, { status });
}

export { mintCsrfToken, ownerKey };
