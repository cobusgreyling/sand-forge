import { describe, expect, it } from "vitest";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  csrfCookieHeader,
  mintCsrfToken,
  readCookie,
  requireCsrf,
  safeEqual,
} from "../src/lib/auth";

function req(method: string, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/x", { method, headers });
}

describe("safeEqual", () => {
  it("matches equal strings and rejects different ones", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("readCookie", () => {
  it("reads a named cookie among several", () => {
    const r = req("GET", { cookie: "a=1; shore_csrf=tok; b=2" });
    expect(readCookie(r, "shore_csrf")).toBe("tok");
    expect(readCookie(r, "missing")).toBeNull();
  });

  it("does not throw on malformed percent-encoding", () => {
    const r = req("GET", { cookie: "shore_csrf=%E0%A4%A" });
    expect(readCookie(r, "shore_csrf")).toBe("%E0%A4%A");
  });
});

describe("requireCsrf", () => {
  it("skips safe methods", () => {
    expect(requireCsrf(req("GET"))).toBeNull();
    expect(requireCsrf(req("HEAD"))).toBeNull();
  });

  it("accepts a matching cookie and header", () => {
    const token = mintCsrfToken();
    const r = req("POST", {
      cookie: `${CSRF_COOKIE}=${token}`,
      [CSRF_HEADER]: token,
    });
    expect(requireCsrf(r)).toBeNull();
  });

  it("rejects missing or mismatched tokens with 403", async () => {
    const cases = [
      req("POST"),
      req("POST", { cookie: `${CSRF_COOKIE}=a` }),
      req("POST", { [CSRF_HEADER]: "a" }),
      req("POST", { cookie: `${CSRF_COOKIE}=a`, [CSRF_HEADER]: "b" }),
    ];
    for (const r of cases) {
      const res = requireCsrf(r);
      expect(res?.status).toBe(403);
      expect(await res?.json()).toMatchObject({ code: "csrf" });
    }
  });
});

describe("csrfCookieHeader", () => {
  it("is HttpOnly and SameSite=Strict", () => {
    const header = csrfCookieHeader("tok");
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
  });
});
