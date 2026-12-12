import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { requireIdentity } from "../../cursor/identity";

export type ShoreUser = {
  id: string;
  email: string;
  name: string;
  kind: "person" | "key";
};

const CSRF_COOKIE = "shore_csrf";
const CSRF_HEADER = "x-shore-csrf";

export function ownerKey(user: ShoreUser): string {
  return user.id;
}

export async function requireUser(
  request: Request,
): Promise<ShoreUser | Response> {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;

  return {
    id: identity.sub,
    email: identity.email || "",
    name: identity.name || (identity.kind === "key" ? "API key" : "User"),
    kind: identity.kind,
  };
}

export function mintCsrfToken(): string {
  return randomBytes(24).toString("hex");
}

export function csrfCookieHeader(token: string): string {
  const secure =
    process.env.NODE_ENV === "production" || Boolean(process.env.CURSOR_APP_ID);
  return `${CSRF_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${
    secure ? "; Secure" : ""
  }; Max-Age=86400`;
}

export function readCookie(request: Request, name: string): string | null {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k !== name) continue;
    const value = rest.join("=");
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

export function requireCsrf(request: Request): Response | null {
  if (request.method === "GET" || request.method === "HEAD") return null;
  const cookie = readCookie(request, CSRF_COOKIE);
  const header = request.headers.get(CSRF_HEADER);
  if (!cookie || !header || !safeEqual(cookie, header)) {
    return Response.json(
      { error: "CSRF validation failed", code: "csrf" },
      { status: 403 },
    );
  }
  return null;
}

/** Constant-time compare for CSRF / tokens (hashes first so lengths never leak). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export { CSRF_COOKIE, CSRF_HEADER };
