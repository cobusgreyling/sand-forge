import { badRequest, ShoreError } from "@/lib/errors";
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

/** Maps any thrown value to a JSON response; unexpected errors are logged, not leaked. */
export function routeError(error: unknown): Response {
  if (error instanceof ShoreError) {
    return errorJson(error.message, error.status, error.code);
  }
  console.error("[shore] unexpected error:", error);
  return errorJson("Internal server error", 500, "internal");
}

/** Parses a JSON object body, rejecting malformed or non-object payloads with 400. */
export async function readJson<T extends object>(
  request: Request,
  opts: { optional?: boolean } = {},
): Promise<Partial<T>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    if (opts.optional) return {};
    throw badRequest("Request body must be valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw badRequest("Request body must be a JSON object");
  }
  return parsed as Partial<T>;
}
