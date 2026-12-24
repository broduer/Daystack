import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SMOKE_URL,
  DEFAULT_TIMEOUT_MS,
  TEXT_SAMPLE,
  demoReceiptPath,
  endpointFor,
  formatReport,
  helpText,
  inspectOutcome,
  loadDemoReceiptDataUrl,
  loadEnvFiles,
  main,
  parseArgs,
  runSmoke,
  type SmokeOptions,
} from "@/scripts/smoke-ai-parse";

const NOW = new Date("2026-12-24T14:00:00.000Z");

type FetchImpl = (input: string, init: RequestInit) => Promise<Response>;

function draft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "Electric bill",
    category: "Money",
    nextAction: "Pay the electric bill",
    dueAt: "2026-12-25T23:59:59-05:00",
    expiresAt: null,
    amount: 142,
    effortMins: 5,
    locationHint: "Online",
    repeatCycle: "monthly",
    quantity: 1,
    confidence: 0.92,
    ...overrides,
  };
}

const MILK = draft({
  title: "Milk",
  category: "Food",
  nextAction: "Use the milk",
  dueAt: null,
  expiresAt: "2026-12-25T23:59:59-05:00",
  amount: 4.5,
  locationHint: "Fridge",
  repeatCycle: "none",
  confidence: 0.9,
});

const TEXT_CARDS = [draft(), MILK];
const PHOTO_CARDS = [
  MILK,
  draft({
    title: "Eggs",
    category: "Food",
    nextAction: "Use the eggs",
    dueAt: null,
    expiresAt: "2026-12-27T23:59:59-05:00",
    amount: 5.2,
    locationHint: "Fridge",
    repeatCycle: "none",
    confidence: 0.88,
  }),
  draft({
    title: "Chicken breast",
    category: "Food",
    nextAction: "Cook the chicken breast",
    dueAt: null,
    expiresAt: "2026-12-24T23:59:59-05:00",
    amount: 9.8,
    locationHint: "Fridge",
    repeatCycle: "none",
    confidence: 0.9,
  }),
];

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function mockFetch(
  handler: (body: Record<string, unknown>) => Response | Promise<Response>,
): ReturnType<typeof vi.fn<FetchImpl>> {
  return vi.fn<FetchImpl>(async (_input: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    return handler(body);
  });
}

function requestBody(fetchMock: ReturnType<typeof mockFetch>, index: number): Record<string, unknown> {
  const call = fetchMock.mock.calls[index];
  return JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
}

function baseOptions(overrides: Partial<SmokeOptions> = {}): SmokeOptions {
  return {
    url: "http://localhost:3000",
    textOnly: false,
    requireAi: false,
    timeoutMs: 5000,
    help: false,
    ...overrides,
  };
}

describe("smoke:ai argument parsing", () => {
  it("uses safe defaults and reads the target URL from env or flags", () => {
    expect(parseArgs([], {})).toEqual({
      url: DEFAULT_SMOKE_URL,
      textOnly: false,
      requireAi: false,
      timeoutMs: DEFAULT_TIMEOUT_MS,
      help: false,
    });
    expect(parseArgs([], { NEXT_PUBLIC_PARSE_API_URL: "https://mobile.example" }).url).toBe(
      "https://mobile.example",
    );
    expect(
      parseArgs([], {
        DAYSTACK_SMOKE_URL: "https://smoke.example",
        NEXT_PUBLIC_PARSE_API_URL: "https://mobile.example",
      }).url,
    ).toBe("https://smoke.example");
    expect(
      parseArgs(["--url", "https://daystack.example", "--text-only", "--require-ai", "--timeout=60000"], {
        DAYSTACK_SMOKE_URL: "https://ignored.example",
      }),
    ).toMatchObject({
      url: "https://daystack.example",
      textOnly: true,
      requireAi: true,
      timeoutMs: 60000,
    });
    expect(parseArgs(["--url=https://x.test", "--timeout", "1500"], {}).timeoutMs).toBe(1500);
  });

  it("rejects unknown flags and bad values with a clear error", () => {
    expect(() => parseArgs(["--bogus"], {})).toThrow(/Unknown option: --bogus/);
    expect(() => parseArgs(["--url"], {})).toThrow(/--url needs a base URL/);
    expect(() => parseArgs(["--url", "--text-only"], {})).toThrow(/--url needs a base URL/);
    expect(() => parseArgs(["--timeout", "10"], {})).toThrow(/--timeout needs milliseconds/);
    expect(() => parseArgs(["--timeout=abc"], {})).toThrow(/--timeout needs milliseconds/);
  });

  it("prints usage for --help", () => {
    expect(parseArgs(["--help"], {}).help).toBe(true);
    expect(helpText()).toContain("Usage: npm run smoke:ai -- [options]");
    expect(helpText()).toContain("--require-ai");
    expect(helpText()).toContain("--text-only");
    expect(helpText()).toContain("Exit codes:");
  });
});

describe("smoke:ai endpoint and outcome checks", () => {
  it("normalizes base URLs and full endpoint URLs", () => {
    expect(endpointFor("http://localhost:3000")).toBe("http://localhost:3000/api/parse");
    expect(endpointFor("https://daystack.example/")).toBe("https://daystack.example/api/parse");
    expect(endpointFor("https://daystack.example/base")).toBe("https://daystack.example/base/api/parse");
    expect(endpointFor("http://localhost:3000/api/parse")).toBe("http://localhost:3000/api/parse");
    expect(() => endpointFor("localhost:3000")).toThrow(/must start with http/);
    expect(() => endpointFor("ftp://localhost")).toThrow(/must start with http/);
    expect(() => endpointFor("not a url")).toThrow(/not a valid URL/);
  });

  it("classifies live AI, no-key, fallback, and invalid responses", () => {
    const passed = inspectOutcome({ engine: "ai", items: TEXT_CARDS });
    expect(passed.kind).toBe("pass");
    expect(passed.detail).toContain("live AI returned 2 cards");
    expect(passed.detail).toContain("Electric bill ($142)");
    expect(passed.items).toHaveLength(2);

    expect(
      inspectOutcome({
        engine: "mock",
        items: [],
        notice: "No AI key is configured on the server, so Daystack used its built-in parser.",
      }).kind,
    ).toBe("no-key");

    const fallback = inspectOutcome({
      engine: "mock",
      items: [],
      notice: "The AI parser was not available, so Daystack used its built-in parser.",
    });
    expect(fallback.kind).toBe("fallback");
    expect(fallback.detail).toContain("AI parser was not available");

    expect(inspectOutcome(null).kind).toBe("invalid");
    expect(inspectOutcome({ engine: "ai", items: [] }).kind).toBe("invalid");
    expect(inspectOutcome({ engine: "ai", items: "nope" }).kind).toBe("invalid");
    expect(inspectOutcome({ engine: "other", items: TEXT_CARDS }).kind).toBe("invalid");
    const badCards = inspectOutcome({ engine: "ai", items: [draft({ category: "Nope", dueAt: "never" })] });
    expect(badCards.kind).toBe("invalid");
    expect(badCards.detail).toContain("failed validation");
    expect(badCards.detail).toContain("unknown category");
    expect(badCards.detail).toContain("invalid dueAt");
  });

  it("loads the demo receipt photo as a PNG data URL", () => {
    expect(demoReceiptPath()).toMatch(/public[\\/]demo-receipt\.png$/);
    const dataUrl = loadDemoReceiptDataUrl();
    expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(dataUrl.length).toBeGreaterThan(1000);
  });
});

describe("smoke:ai run behavior", () => {
  it("passes both checks against live-shaped text and photo responses", async () => {
    const fetchMock = mockFetch((body) =>
      jsonResponse({ engine: "ai", items: body.imageDataUrl ? PHOTO_CARDS : TEXT_CARDS }),
    );
    const result = await runSmoke(baseOptions(), {
      fetchImpl: fetchMock,
      now: () => NOW,
      imageDataUrl: "data:image/png;base64,AAAA",
    });

    expect(result.status).toBe("passed");
    expect(result.exitCode).toBe(0);
    expect(result.checks.map((check) => [check.name, check.status])).toEqual([
      ["text", "pass"],
      ["photo", "pass"],
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://localhost:3000/api/parse");
    const textBody = requestBody(fetchMock, 0);
    expect(textBody.text).toBe(TEXT_SAMPLE);
    expect(textBody.now).toBe(NOW.toISOString());
    expect(textBody.utcOffsetMinutes).toBe(NOW.getTimezoneOffset());
    expect(textBody.imageDataUrl).toBeUndefined();
    const photoBody = requestBody(fetchMock, 1);
    expect(photoBody.imageDataUrl).toBe("data:image/png;base64,AAAA");
    expect(photoBody.text).toBeUndefined();
    expect(formatReport(result, baseOptions())).toContain("Result: PASSED (2 checks).");
  });

  it("runs only the text check with --text-only", async () => {
    const fetchMock = mockFetch(() => jsonResponse({ engine: "ai", items: TEXT_CARDS }));
    const result = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: fetchMock,
      now: () => NOW,
    });
    expect(result.status).toBe("passed");
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0]?.name).toBe("text");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(formatReport(result, baseOptions({ textOnly: true }))).toContain("Result: PASSED (1 check).");
  });

  it("skips without an AI key and fails instead when --require-ai is set", async () => {
    const fetchMock = mockFetch(() =>
      jsonResponse({
        engine: "mock",
        items: [],
        notice: "No AI key is configured on the server, so Daystack used its built-in parser.",
      }),
    );
    const skipped = await runSmoke(baseOptions(), { fetchImpl: fetchMock, now: () => NOW });
    expect(skipped.status).toBe("skipped");
    expect(skipped.exitCode).toBe(0);
    expect(skipped.checks).toEqual([
      expect.objectContaining({ name: "text", status: "skip", detail: expect.stringContaining("no AI key") }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(formatReport(skipped, baseOptions())).toContain("Result: SKIPPED.");

    const required = await runSmoke(baseOptions({ requireAi: true }), {
      fetchImpl: fetchMock,
      now: () => NOW,
    });
    expect(required.status).toBe("failed");
    expect(required.exitCode).toBe(1);
    expect(formatReport(required, baseOptions({ requireAi: true }))).toContain("--require-ai was set");
  });

  it("fails when the server falls back to the built-in parser", async () => {
    const fetchMock = mockFetch(() =>
      jsonResponse({
        engine: "mock",
        items: TEXT_CARDS,
        notice: "The AI parser was not available, so Daystack used its built-in parser.",
      }),
    );
    const result = await runSmoke(baseOptions(), { fetchImpl: fetchMock, now: () => NOW });
    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.checks[0]?.status).toBe("fail");
    expect(result.checks[0]?.detail).toContain("fell back");
    expect(result.checks[0]?.detail).toContain("AI parser was not available");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(formatReport(result, baseOptions())).toContain("Result: FAILED.");
  });

  it("fails when live AI misses the facts in the sample note", async () => {
    const fetchMock = mockFetch(() =>
      jsonResponse({
        engine: "ai",
        items: [
          draft({
            title: "Buy furnace filter",
            category: "Errand",
            nextAction: "Buy furnace filter",
            amount: null,
            dueAt: null,
            repeatCycle: "none",
          }),
        ],
      }),
    );
    const result = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: fetchMock,
      now: () => NOW,
    });
    expect(result.status).toBe("failed");
    expect(result.checks[0]?.detail).toContain("sample facts were missing");
    expect(result.checks[0]?.detail).toContain("Electric bill with amount $142");
    expect(result.checks[0]?.detail).toContain("Food milk card with an expiry date");
  });

  it("requires the bill amount on the bill card and milk to be a dated Food card", async () => {
    // A milk card priced $142 must not satisfy the bill check.
    const wrongBill = mockFetch(() =>
      jsonResponse({ engine: "ai", items: [draft({ amount: null }), { ...MILK, amount: 142 }] }),
    );
    const billResult = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: wrongBill,
      now: () => NOW,
    });
    expect(billResult.status).toBe("failed");
    expect(billResult.checks[0]?.detail).toContain("Electric bill with amount $142");
    expect(billResult.checks[0]?.detail).not.toContain("Food milk card");

    // A milk card without an expiry date does not prove the date was parsed.
    const wrongMilk = mockFetch(() =>
      jsonResponse({
        engine: "ai",
        items: [draft(), { ...MILK, category: "Home", expiresAt: null }],
      }),
    );
    const milkResult = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: wrongMilk,
      now: () => NOW,
    });
    expect(milkResult.status).toBe("failed");
    expect(milkResult.checks[0]?.detail).toContain("Food milk card with an expiry date");
    expect(milkResult.checks[0]?.detail).not.toContain("Electric bill with amount $142");
  });

  it("fails when the AI response cards are malformed", async () => {
    const fetchMock = mockFetch(() =>
      jsonResponse({ engine: "ai", items: [draft({ category: "Nope", dueAt: "never" })] }),
    );
    const result = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: fetchMock,
      now: () => NOW,
    });
    expect(result.status).toBe("failed");
    expect(result.checks[0]?.detail).toContain("failed validation");
  });

  it("fails when the photo request falls back after the text check passes", async () => {
    const fetchMock = mockFetch((body) =>
      body.imageDataUrl
        ? jsonResponse({
            engine: "mock",
            items: [],
            notice:
              "The AI parser was not available, so Daystack used a sample receipt result. Edit it to match your photo.",
          })
        : jsonResponse({ engine: "ai", items: TEXT_CARDS }),
    );
    const result = await runSmoke(baseOptions(), {
      fetchImpl: fetchMock,
      now: () => NOW,
      imageDataUrl: "data:image/png;base64,AAAA",
    });
    expect(result.status).toBe("failed");
    expect(result.checks[0]?.status).toBe("pass");
    expect(result.checks[1]?.status).toBe("fail");
    expect(result.checks[1]?.detail).toContain("photo request fell back");
  });

  it("fails when the photo result does not look like the demo receipt", async () => {
    const fetchMock = mockFetch((body) =>
      body.imageDataUrl
        ? jsonResponse({
            engine: "ai",
            items: [
              draft({
                title: "Laundry",
                category: "Home",
                nextAction: "Do the laundry",
                dueAt: null,
                expiresAt: null,
                amount: null,
                repeatCycle: "none",
              }),
            ],
          })
        : jsonResponse({ engine: "ai", items: TEXT_CARDS }),
    );
    const result = await runSmoke(baseOptions(), {
      fetchImpl: fetchMock,
      now: () => NOW,
      imageDataUrl: "data:image/png;base64,AAAA",
    });
    expect(result.status).toBe("failed");
    expect(result.checks[0]?.status).toBe("pass");
    expect(result.checks[1]?.status).toBe("fail");
    expect(result.checks[1]?.detail).toContain("did not look like the demo receipt");
    expect(result.checks[1]?.detail).toContain("at least 3 Food cards with expiry dates");
  });

  it("fails on empty and non-JSON responses", async () => {
    const empty = mockFetch(() => new Response("", { status: 200 }));
    const emptyResult = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: empty,
      now: () => NOW,
    });
    expect(emptyResult.status).toBe("failed");
    expect(emptyResult.checks[0]?.detail).toContain("empty response");

    const html = mockFetch(() => new Response("<html>not json</html>", { status: 200 }));
    const htmlResult = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: html,
      now: () => NOW,
    });
    expect(htmlResult.status).toBe("failed");
    expect(htmlResult.checks[0]?.detail).toContain("non-JSON response");
  });

  it("fails with a timeout message when the request aborts", async () => {
    const timedOut: FetchImpl = async () => {
      const error = new Error("aborted");
      error.name = "TimeoutError";
      throw error;
    };
    const result = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: vi.fn<FetchImpl>(timedOut),
      now: () => NOW,
    });
    expect(result.status).toBe("failed");
    expect(result.checks[0]?.detail).toContain("timed out after 5000 ms");
  });

  it("turns HTTP errors and network errors into clear failures", async () => {
    const rateLimited = mockFetch(() =>
      jsonResponse({ error: "Too many AI parses in a row. Wait a minute and try again." }, 429, {
        "Retry-After": "42",
      }),
    );
    const rateResult = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: rateLimited,
      now: () => NOW,
    });
    expect(rateResult.status).toBe("failed");
    expect(rateResult.checks[0]?.detail).toContain("HTTP 429");
    expect(rateResult.checks[0]?.detail).toContain("Retry-After: 42s");
    expect(rateResult.checks[0]?.detail).toContain("Too many AI parses");

    const down: FetchImpl = async () => {
      throw new TypeError("fetch failed");
    };
    const downResult = await runSmoke(baseOptions({ textOnly: true }), {
      fetchImpl: vi.fn<FetchImpl>(down),
      now: () => NOW,
    });
    expect(downResult.status).toBe("failed");
    expect(downResult.checks[0]?.detail).toContain("could not reach");
  });

  it("returns clear CLI exit codes for help, bad options, and invalid URLs", async () => {
    const logs: string[] = [];
    const errors: string[] = [];
    const deps = {
      log: (line: string) => logs.push(line),
      errorLog: (line: string) => errors.push(line),
      env: {},
    };
    expect(await main(["--help"], deps)).toBe(0);
    expect(logs.join("\n")).toContain("Usage: npm run smoke:ai -- [options]");
    expect(await main(["--bogus"], deps)).toBe(2);
    expect(errors.join("\n")).toContain("Unknown option: --bogus");
    expect(await main(["--url", "ftp://localhost:3000"], deps)).toBe(2);
    expect(errors.join("\n")).toContain("must start with http");
  });

  it("loads only URL defaults from env files and keeps existing values", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "daystack-smoke-env-"));
    const keys = ["DAYSTACK_SMOKE_URL", "NEXT_PUBLIC_PARSE_API_URL", "AI_API_KEY", "OPENAI_API_KEY", "OTHER_SECRET"];
    const saved = new Map(keys.map((key) => [key, process.env[key]]));
    try {
      writeFileSync(
        path.join(dir, ".env.local"),
        [
          "DAYSTACK_SMOKE_URL=https://local.example",
          "NEXT_PUBLIC_PARSE_API_URL=https://local-mobile.example",
          "AI_API_KEY=should-not-load",
          "OTHER_SECRET=ignored",
        ].join("\n"),
      );
      writeFileSync(
        path.join(dir, ".env"),
        ["DAYSTACK_SMOKE_URL=https://env.example", "NEXT_PUBLIC_PARSE_API_URL=https://env-mobile.example"].join("\n"),
      );
      for (const key of keys) delete process.env[key];

      loadEnvFiles(dir);
      expect(process.env.DAYSTACK_SMOKE_URL).toBe("https://local.example");
      expect(process.env.NEXT_PUBLIC_PARSE_API_URL).toBe("https://local-mobile.example");
      expect(process.env.AI_API_KEY).toBeUndefined();
      expect(process.env.OPENAI_API_KEY).toBeUndefined();
      expect(process.env.OTHER_SECRET).toBeUndefined();
      expect(parseArgs([], process.env).url).toBe("https://local.example");

      process.env.DAYSTACK_SMOKE_URL = "https://existing.example";
      process.env.NEXT_PUBLIC_PARSE_API_URL = "https://existing-mobile.example";
      loadEnvFiles(dir);
      expect(process.env.DAYSTACK_SMOKE_URL).toBe("https://existing.example");
      expect(process.env.NEXT_PUBLIC_PARSE_API_URL).toBe("https://existing-mobile.example");
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
