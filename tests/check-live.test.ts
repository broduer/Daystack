import { describe, expect, it, vi } from "vitest";
import {
  API_PARSE_PATH,
  DEFAULT_LIVE_URL,
  LIVE_ENDPOINTS,
  LIVE_ROUTES,
  SHARE_TARGET_PATH,
  checkPageHtml,
  checkSecurityHeaders,
  extractTitle,
  formatReport,
  freshRouteUrl,
  helpText,
  main,
  parseArgs,
  runLiveCheck,
  type FetchImpl,
  type LiveCheckDeps,
} from "@/scripts/check-live";
import { PAGE_HEADINGS, pageHeadingForPath } from "@/lib/page-headings";

const TOTAL_CHECKS = LIVE_ROUTES.length + LIVE_ENDPOINTS.length;

function htmlPage(
  title: string,
  heading = title,
  body = "Daystack live page with enough visible words to pass.",
): string {
  return `<!DOCTYPE html><html lang="en"><head><title>${title}</title></head><body><main><h1>${heading}</h1><p>${body}</p></main></body></html>`;
}

function routePage(route: (typeof LIVE_ROUTES)[number]): string {
  return htmlPage(route.title, route.heading);
}

function jsonResponse(value: unknown, status: number): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function goodResponse(path: string): Response {
  if (path === API_PARSE_PATH) {
    return jsonResponse({ error: "Add a note or a photo first." }, 400);
  }
  if (path === SHARE_TARGET_PATH) {
    return new Response(null, { status: 303, headers: { Location: "/dump" } });
  }
  const route = LIVE_ROUTES.find((entry) => entry.path === path);
  if (!route) {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
  }
  return new Response(routePage(route), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' 'sha256-abc='; connect-src 'self'; frame-ancestors 'self'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function goodFetch(): ReturnType<typeof vi.fn<FetchImpl>> {
  return vi.fn<FetchImpl>(async (input: string) => goodResponse(new URL(input).pathname));
}

function deps(overrides: Partial<LiveCheckDeps> = {}): LiveCheckDeps {
  return {
    env: {},
    token: () => "fresh-token",
    log: vi.fn(),
    errorLog: vi.fn(),
    ...overrides,
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function options(overrides: Partial<{ url: string; timeoutMs: number; help: boolean }> = {}) {
  return { url: "https://example.com", timeoutMs: 5000, help: false, ...overrides };
}

describe("boot headings match the live check", () => {
  it("keeps every page route heading aligned with the boot screen heading", () => {
    expect(Object.fromEntries(LIVE_ROUTES.map((route) => [route.path, route.heading]))).toEqual(PAGE_HEADINGS);
    expect(pageHeadingForPath("/pantry/")).toBe("Use it before you lose it.");
    expect(pageHeadingForPath("/unknown")).toBeNull();
    expect(pageHeadingForPath("/")).toBe("Today.");
  });
});

describe("check:live options", () => {
  it("uses the live site by default and accepts --url and --timeout", () => {
    expect(parseArgs([], {})).toEqual({ url: DEFAULT_LIVE_URL, timeoutMs: 15_000, help: false });
    expect(parseArgs([], { DAYSTACK_LIVE_URL: "https://example.com/path/" })).toMatchObject({
      url: "https://example.com",
    });
    expect(parseArgs(["--url", "http://localhost:3000", "--timeout=5000"], {})).toEqual({
      url: "http://localhost:3000",
      timeoutMs: 5000,
      help: false,
    });
    expect(parseArgs(["--help"], {}).help).toBe(true);
    expect(helpText()).toContain("npm run check:live");
    expect(helpText()).toContain("/api/parse");
    expect(helpText()).toContain("/share-target");
  });

  it("rejects bad options with exit code 2", async () => {
    expect(() => parseArgs(["--url"], {})).toThrow(/--url needs/);
    expect(() => parseArgs(["--url", "not-a-url"], {})).toThrow(/full http/);
    expect(() => parseArgs(["--url", "ftp://example.com"], {})).toThrow(/http:\/\//);
    expect(() => parseArgs(["--timeout", "50"], {})).toThrow(/--timeout/);
    expect(() => parseArgs(["--wat"], {})).toThrow(/Unknown option/);
    const errorLog = vi.fn();
    const log = vi.fn();
    const code = await main(["--timeout", "0"], deps({ log, errorLog }));
    expect(code).toBe(2);
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining("--timeout"));
    expect(log).not.toHaveBeenCalled();
  });
});

describe("checkPageHtml with route headings", () => {
  const route = LIVE_ROUTES.find((entry) => entry.path === "/pantry")!;

  it("accepts a page with the expected title and heading", () => {
    expect(checkPageHtml(htmlPage(route.title, route.heading), route)).toBeNull();
    expect(checkPageHtml(htmlPage(route.title, "Use it before you lose it<span>.</span>"), route)).toBeNull();
    expect(extractTitle(htmlPage("Pantry &amp; more", route.heading))).toBe("Pantry & more");
  });

  it("rejects empty or wrong pages and reports a missing or wrong heading clearly", () => {
    expect(checkPageHtml("", route)).toBe("Empty page");
    expect(checkPageHtml("<html><head><title>Pantry · Daystack</title></head><body></body></html>", route)).toBe(
      "Empty page",
    );
    expect(
      checkPageHtml(
        "<html><head><title>Pantry · Daystack</title></head><body><script>window.__DATA__ = 1;</script></body></html>",
        route,
      ),
    ).toBe("Empty page");
    expect(checkPageHtml(htmlPage("Dump · Daystack", route.heading), route)).toBe(
      'Unexpected title "Dump · Daystack"',
    );
    expect(
      checkPageHtml(
        "<html><head><title>Pantry · Daystack</title></head><body><main><p>Daystack live page with enough visible words to pass.</p></main></body></html>",
        route,
      ),
    ).toBe('Missing heading "Use it before you lose it."');
    expect(checkPageHtml(htmlPage(route.title, "Some other heading"), route)).toBe(
      'Unexpected heading "Some other heading" (expected "Use it before you lose it.")',
    );
  });
});

describe("check:live run", () => {
  it("loads every page with its heading and checks the parse API and share target", async () => {
    const fetchMock = goodFetch();
    let tick = 0;
    const log = vi.fn();
    const ctx = deps({ fetchImpl: fetchMock, log, now: () => (tick += 500) });
    const code = await main([], ctx);
    expect(code).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(TOTAL_CHECKS);

    const calls = fetchMock.mock.calls.map(([input, init]) => ({ url: new URL(input), init }));
    const expectedPaths = [...LIVE_ROUTES.map((route) => route.path), API_PARSE_PATH, SHARE_TARGET_PATH, "/week"];
    expect(calls.map((call) => call.url.pathname)).toEqual(expectedPaths);
    expect(new Set(calls.map((call) => call.url.searchParams.get("live-check"))).size).toBe(TOTAL_CHECKS);

    for (const call of calls) {
      expect(call.init.cache).toBe("no-store");
      expect((call.init.headers as Record<string, string>)["Cache-Control"]).toBe("no-cache");
      expect((call.init.headers as Record<string, string>).Pragma).toBe("no-cache");
    }
    for (const route of LIVE_ROUTES) {
      const call = calls.find((entry) => entry.url.pathname === route.path)!;
      expect(call.init.method).toBe("GET");
      expect(call.init.redirect).toBe("follow");
    }
    const apiCall = calls.find((entry) => entry.url.pathname === API_PARSE_PATH)!;
    expect(apiCall.init.method).toBe("POST");
    expect(apiCall.init.body).toBe("{}");
    expect((apiCall.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    const shareCall = calls.find((entry) => entry.url.pathname === SHARE_TARGET_PATH)!;
    expect(shareCall.init.method).toBe("GET");
    expect(shareCall.init.redirect).toBe("manual");

    const report = String(log.mock.calls[0]?.[0] ?? "");
    for (const route of LIVE_ROUTES) {
      expect(report).toMatch(new RegExp(`${escapeRegex(route.path)}\\s+200\\s+0\\.50s\\s+\\d+ B\\s+OK`));
    }
    expect(report).toMatch(/\/api\/parse\s+400\s+0\.50s\s+\d+ B\s+OK \(expected 400\)/);
    expect(report).toMatch(/\/share-target\s+303\s+0\.50s\s+\d+ B\s+OK \(redirects to \/dump\)/);
    expect(report).toContain("Result: PASSED — 10 checks passed (7 page routes, 3 endpoints).");
    expect(freshRouteUrl("https://example.com/", "/pantry", "abc")).toBe(
      "https://example.com/pantry?live-check=abc",
    );
  });

  it("fails with a clear line when a heading is missing and still checks the other targets", async () => {
    const fetchMock = vi.fn<FetchImpl>(async (input: string) => {
      const path = new URL(input).pathname;
      if (path === "/pantry") {
        return new Response(
          "<html><head><title>Pantry · Daystack</title></head><body><main><p>Daystack live page with enough visible words to pass.</p></main></body></html>",
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
        );
      }
      return goodResponse(path);
    });
    const log = vi.fn();
    const code = await main([], deps({ fetchImpl: fetchMock, log, now: () => 0 }));
    expect(code).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(TOTAL_CHECKS);
    const report = String(log.mock.calls[0]?.[0] ?? "");
    expect(report).toMatch(
      /\/pantry\s+200\s+0\.00s.*Missing heading "Use it before you lose it\."/,
    );
    expect(report).toContain("Result: FAILED — 1 of 10 checks failed.");
  });

  it("fails when a route returns an HTTP error but still checks the other routes", async () => {
    const fetchMock = vi.fn<FetchImpl>(async (input: string) => {
      const path = new URL(input).pathname;
      if (path === "/pantry") {
        return new Response("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
      }
      return goodResponse(path);
    });
    const log = vi.fn();
    const code = await main([], deps({ fetchImpl: fetchMock, log, now: () => 0 }));
    expect(code).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(TOTAL_CHECKS);
    const report = String(log.mock.calls[0]?.[0] ?? "");
    expect(report).toMatch(/\/pantry\s+500\s+0\.00s.*HTTP 500/);
    expect(report).toContain("Result: FAILED — 1 of 10 checks failed.");
  });

  it("fails when a route returns an empty page or a non-HTML body", async () => {
    const fetchMock = vi.fn<FetchImpl>(async (input: string) => {
      const path = new URL(input).pathname;
      if (path === "/vault") {
        return new Response(
          '<html><head><title>Vault · Daystack</title></head><body><div id="root"></div></body></html>',
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
        );
      }
      if (path === "/search") {
        return jsonResponse({ ok: true }, 200);
      }
      return goodResponse(path);
    });
    const code = await main([], deps({ fetchImpl: fetchMock, log: vi.fn(), now: () => 0 }));
    expect(code).toBe(1);
    const summary = await runLiveCheck(options(), { fetchImpl: fetchMock, token: () => "t", now: () => 0 });
    expect(summary.results.find((result) => result.path === "/vault")?.detail).toBe("Empty page");
    expect(summary.results.find((result) => result.path === "/search")?.detail).toBe(
      "Not HTML (application/json; charset=utf-8)",
    );
  });

  it("accepts a valid /api/parse reply and fails invalid API replies", async () => {
    const validFetch = vi.fn<FetchImpl>(async (input: string) => {
      const path = new URL(input).pathname;
      if (path === API_PARSE_PATH) {
        return jsonResponse({ engine: "mock", items: [{ title: "Milk", category: "Food" }] }, 200);
      }
      return goodResponse(path);
    });
    const valid = await runLiveCheck(options(), { fetchImpl: validFetch, token: () => "t", now: () => 0 });
    expect(valid.exitCode).toBe(0);
    expect(valid.results.find((result) => result.path === API_PARSE_PATH)).toMatchObject({
      kind: "api-parse",
      ok: true,
      status: 200,
      detail: "OK (parse reply)",
    });

    const cases: Array<{ body: string; status: number; detail: string }> = [
      {
        body: JSON.stringify({ engine: "mock", items: "nope" }),
        status: 200,
        detail: "Invalid parse reply (need engine and valid items)",
      },
      {
        body: JSON.stringify({ engine: "mock", items: ["garbage"] }),
        status: 200,
        detail: "Invalid parse reply (need engine and valid items)",
      },
      {
        body: JSON.stringify({ engine: "mock", items: [{ title: "Milk" }] }),
        status: 200,
        detail: "Invalid parse reply (need engine and valid items)",
      },
      {
        body: JSON.stringify({ engine: "mock", items: [{ title: "Milk", category: "Unknown" }] }),
        status: 200,
        detail: "Invalid parse reply (need engine and valid items)",
      },
      {
        body: JSON.stringify({ engine: "other", items: [] }),
        status: 200,
        detail: "Invalid parse reply (need engine and valid items)",
      },
      { body: JSON.stringify({ error: " " }), status: 400, detail: "Invalid 400 reply (missing JSON error)" },
      { body: "not json", status: 400, detail: "Invalid 400 reply (missing JSON error)" },
      { body: JSON.stringify({ error: "boom" }), status: 500, detail: "HTTP 500" },
    ];
    for (const testCase of cases) {
      const fetchMock = vi.fn<FetchImpl>(async (input: string) => {
        const path = new URL(input).pathname;
        if (path === API_PARSE_PATH) {
          return new Response(testCase.body, {
            status: testCase.status,
            headers: { "Content-Type": "application/json; charset=utf-8" },
          });
        }
        return goodResponse(path);
      });
      const summary = await runLiveCheck(options(), {
        fetchImpl: fetchMock,
        token: () => "t",
        now: () => 0,
      });
      expect(summary.exitCode).toBe(1);
      expect(summary.results.find((result) => result.path === API_PARSE_PATH)).toMatchObject({
        ok: false,
        status: testCase.status,
        detail: testCase.detail,
      });
    }

    const wrongTypeFetch = vi.fn<FetchImpl>(async (input: string) => {
      const path = new URL(input).pathname;
      if (path === API_PARSE_PATH) {
        return new Response(
          JSON.stringify({ engine: "mock", items: [{ title: "Milk", category: "Food" }] }),
          { status: 200, headers: { "Content-Type": "text/plain" } },
        );
      }
      return goodResponse(path);
    });
    const wrongType = await runLiveCheck(options(), {
      fetchImpl: wrongTypeFetch,
      token: () => "t",
      now: () => 0,
    });
    expect(wrongType.exitCode).toBe(1);
    expect(wrongType.results.find((result) => result.path === API_PARSE_PATH)).toMatchObject({
      ok: false,
      status: 200,
      detail: "Invalid parse reply (need engine and valid items)",
    });
  });

  it("accepts a share-target redirect to /dump and rejects wrong redirects", async () => {
    const validFetch = vi.fn<FetchImpl>(async (input: string) => {
      const path = new URL(input).pathname;
      if (path === SHARE_TARGET_PATH) {
        return new Response(null, {
          status: 303,
          headers: { Location: "https://example.com/dump?shareTitle=Hello" },
        });
      }
      return goodResponse(path);
    });
    const valid = await runLiveCheck(options(), { fetchImpl: validFetch, token: () => "t", now: () => 0 });
    expect(valid.exitCode).toBe(0);
    expect(valid.results.find((result) => result.path === SHARE_TARGET_PATH)).toMatchObject({
      kind: "share-target",
      ok: true,
      status: 303,
      detail: "OK (redirects to /dump)",
    });

    const cases: Array<{ location: string | null; status: number; detail: string }> = [
      {
        location: "https://evil.example/dump",
        status: 303,
        detail: "Redirects off-site to https://evil.example, not /dump",
      },
      { location: "/week", status: 303, detail: "Redirects to /week, not /dump" },
      { location: null, status: 303, detail: "Redirect has no location" },
      { location: "/dump", status: 200, detail: "Expected redirect to /dump (HTTP 200)" },
      { location: "/dump", status: 500, detail: "HTTP 500" },
    ];
    for (const testCase of cases) {
      const fetchMock = vi.fn<FetchImpl>(async (input: string) => {
        const path = new URL(input).pathname;
        if (path === SHARE_TARGET_PATH) {
          const headers: Record<string, string> = {};
          if (testCase.location) headers.Location = testCase.location;
          return new Response(testCase.status === 200 ? "<html>ok</html>" : null, {
            status: testCase.status,
            headers,
          });
        }
        return goodResponse(path);
      });
      const summary = await runLiveCheck(options(), {
        fetchImpl: fetchMock,
        token: () => "t",
        now: () => 0,
      });
      expect(summary.exitCode).toBe(1);
      expect(summary.results.find((result) => result.path === SHARE_TARGET_PATH)).toMatchObject({
        ok: false,
        status: testCase.status,
        detail: testCase.detail,
      });
    }
  });

  it("reports a network error and a timeout, and formats the report", async () => {
    const fetchMock = vi.fn<FetchImpl>(async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname;
      if (path === "/settings") throw new Error("connection refused");
      if (path === "/week") {
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        });
      }
      return goodResponse(path);
    });
    const summary = await runLiveCheck(options({ timeoutMs: 10 }), {
      fetchImpl: fetchMock,
      token: () => "t",
    });
    expect(summary.exitCode).toBe(1);
    const settings = summary.results.find((result) => result.path === "/settings");
    const week = summary.results.find((result) => result.path === "/week");
    expect(settings).toMatchObject({ ok: false, status: null, detail: "Network error: connection refused" });
    expect(week).toMatchObject({ ok: false, status: null, detail: "Timed out after 10 ms" });
    const report = formatReport(summary);
    expect(report).toMatch(/\/settings\s+ERR\s+\d+\.\d{2}s.*Network error: connection refused/);
    expect(report).toMatch(/\/week\s+ERR\s+\d+\.\d{2}s.*Timed out after 10 ms/);
    expect(report).toContain("Result: FAILED — 3 of 10 checks failed.");
  });
});

describe("security headers", () => {
  const good = "default-src 'self'; script-src 'self' 'sha256-abc='; connect-src 'self'; frame-ancestors 'self'";
  const check = (policy: string, sniff = "nosniff") => checkSecurityHeaders(new Headers({ "Content-Security-Policy": policy, "X-Content-Type-Options": sniff }));

  it("passes only when outside code, connections, and frames are blocked", () => {
    expect(check(good)).toBeNull();
    expect(checkSecurityHeaders(new Headers())).toBe("No content security policy");
    expect(check(good.replace(" 'sha256-abc='", " 'unsafe-inline'"))).toBe("The policy has no script hashes");
    expect(check(good.replace("script-src 'self'", "script-src 'self' https://cdn.example"))).toBe("The policy allows outside scripts");
    expect(check(good.replace("connect-src 'self'", "connect-src *"))).toBe("The policy allows outside connections");
    expect(check(good.replace("; frame-ancestors 'self'", ""))).toBe("Any site may show the app in a frame");
    expect(check(good, "")).toBe("No nosniff header");
  });
});
