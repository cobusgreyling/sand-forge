import {
  CSRF_HEADER,
  csrfCookieHeader,
  mintCsrfToken,
  requireUser,
} from "@/lib/auth";
import { json } from "@/lib/api";

export async function GET(request: Request) {
  const user = await requireUser(request);
  if (user instanceof Response) return user;

  const csrf = mintCsrfToken();
  const res = json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      kind: user.kind,
    },
    csrfHeader: CSRF_HEADER,
    csrfToken: csrf,
  });
  res.headers.append("set-cookie", csrfCookieHeader(csrf));
  return res;
}
