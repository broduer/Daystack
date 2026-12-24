import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LIVE_URL,
  LIVE_ROUTES,
  checkPageHtml,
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

function htmlPage(title: string, body = "Daystack live page with enough visible words to pass."): string {
  return `<!DOCTYPE html><html lang="en"><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
}

function routeTitle(path: string): string {
  return LIVE_ROUTES.find((route) => route.path === path)?.title ?? path;
}

function goodFetch(): ReturnType<typeof vi.fn<FetchImpl>> {
  return vi.fn<FetchImpl>(async (input: string) => {
    const path = new URL(input).pathname;
    return new Response(htmlPage(routeTitle(path)), {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  });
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

describe("checkPageHtml", () => {
  it("accepts a real page and rejects empty, truncated, or wrong pages", () => {
    const route = { path: "/pantry", title: "Pantry · Daystack" };
    expect(checkPageHtml(htmlPage(route.title), route)).toBeNull();
    expect(extractTitle(htmlPage("Pantry &amp; more"))).toBe("Pantry & more");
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
    expect(checkPageHtml(htmlPage("Dump · Daystack"), route)).toBe('Unexpected title "Dump · Daystack"');
  });
});

describe("check:live run", () => {
  it("loads every route with a fresh request and prints route, status, and time", async () => {
    const fetchMock = goodFetch();
    let tick = 0;
    const log = vi.fn();
    const ctx = deps({ fetchImpl: fetchMock, log, now: () => (tick += 500) });
    const code = await main([], ctx);
    expect(code).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(LIVE_ROUTES.length);
    const requested = fetchMock.mock.calls.map(([input]) => new URL(input));
    expect(requested.map((url) => url.pathname)).toEqual(LIVE_ROUTES.map((route) => route.path));
    expect(new Set(requested.map((url) => url.searchParams.get("live-check"))).size).toBe(LIVE_ROUTES.length);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.cache).toBe("no-store");
      expect((init?.headers as Record<string, string>)["Cache-Control"]).toBe("no-cache");
      expect(init?.redirect).toBe("follow");
    }
    const report = String(log.mock.calls[0]?.[0] ?? "");
    for (const route of LIVE_ROUTES) {
      expect(report).toMatch(new RegExp(`${route.path.replace("/", "\\/")}\\s+200\\s+0\\.50s`));
    }
    expect(report).toContain("Result: PASSED — 7 routes loaded with fresh requests.");
    expect(freshRouteUrl("https://example.com/", "/pantry", "abc")).toBe(
      "https://example.com/pantry?live-check=abc",
    );
  });

  it("fails when a route returns an HTTP error but still checks the other routes", async () => {
    const fetchMock = vi.fn<FetchImpl>(async (input: string) => {
      const path = new URL(input).pathname;
      if (path === "/pantry") {
        return new Response("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
      }
      return new Response(htmlPage(routeTitle(path)), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    });
    const log = vi.fn();
    const code = await main([], deps({ fetchImpl: fetchMock, log, now: () => 0 }));
    expect(code).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(LIVE_ROUTES.length);
    const report = String(log.mock.calls[0]?.[0] ?? "");
    expect(report).toMatch(/\/pantry\s+500\s+0\.00s.*HTTP 500/);
    expect(report).toContain("Result: FAILED — 1 of 7 routes failed.");
  });

  it("fails when a route returns an empty page or a non-HTML body", async () => {
    const fetchMock = vi.fn<FetchImpl>(async (input: string) => {
      const path = new URL(input).pathname;
      if (path === "/vault") {
        return new Response(
          "<html><head><title>Vault · Daystack</title></head><body><div id=\"root\"></div></body></html>",
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
        );
      }
      if (path === "/search") {
        return new Response('{"ok":true}', { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(htmlPage(routeTitle(path)), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    });
    const code = await main([], deps({ fetchImpl: fetchMock, log: vi.fn(), now: () => 0 }));
    expect(code).toBe(1);
    const summary = await runLiveCheck(
      { url: "https://example.com", timeoutMs: 5000, help: false },
      { fetchImpl: fetchMock, token: () => "t", now: () => 0 },
    );
    expect(summary.results.find((result) => result.path === "/vault")?.detail).toBe("Empty page");
    expect(summary.results.find((result) => result.path === "/search")?.detail).toBe(
      "Not HTML (application/json)",
    );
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
      return new Response(htmlPage(routeTitle(path)), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    });
    const summary = await runLiveCheck(
      { url: "https://example.com", timeoutMs: 10, help: false },
      { fetchImpl: fetchMock, token: () => "t" },
    );
    expect(summary.exitCode).toBe(1);
    const settings = summary.results.find((result) => result.path === "/settings");
    const week = summary.results.find((result) => result.path === "/week");
    expect(settings).toMatchObject({ ok: false, status: null, detail: "Network error: connection refused" });
    expect(week).toMatchObject({ ok: false, status: null, detail: "Timed out after 10 ms" });
    const report = formatReport(summary);
    expect(report).toMatch(/\/settings\s+ERR\s+\d+\.\d{2}s.*Network error: connection refused/);
    expect(report).toMatch(/\/week\s+ERR\s+\d+\.\d{2}s.*Timed out after 10 ms/);
    expect(report).toContain("Result: FAILED — 2 of 7 routes failed.");
  });
});
