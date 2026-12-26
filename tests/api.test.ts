import { afterEach, describe, expect, it, vi } from "vitest";
import { OPTIONS, POST } from "@/app/api/parse/route";
import { parseWithAi, getAiConfig } from "@/lib/ai-parse";
import {
  BACKUP_MAX_BYTES,
  BACKUP_VERSION,
  backupFilename,
  emptyReset,
  parseBackup,
  parsePersisted,
  serializeBackup,
  serializePersisted,
} from "@/lib/storage";
import { createSeedItems, SEED_IDS } from "@/lib/seed";
import { parseDump, normalizeDraft } from "@/lib/parser";
import type { Item, ParseOutcome } from "@/lib/types";

const AI_ITEM = {
  title: "Electric bill",
  category: "Money",
  nextAction: "Pay the electric bill",
  dueAt: "2026-12-25T23:59:59-05:00",
  expiresAt: null,
  amount: 142,
  effortMins: 4,
  locationHint: "Online",
  repeatCycle: "monthly",
  quantity: 1,
  unit: null,
  confidence: 0.93,
  lowStockThreshold: null,
  estimatedValue: null,
};

function aiResponse(items: unknown[] = [AI_ITEM], status = 200): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ items }) } }],
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/parse", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/parse without an AI key", () => {
  it("falls back to the built-in parser and explains why", async () => {
    vi.stubEnv("AI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const response = await POST(post({ text: "Electric bill $142 due Friday" }));
    expect(response.status).toBe(200);
    const json = (await response.json()) as ParseOutcome;
    expect(json.engine).toBe("mock");
    expect(json.notice).toContain("built-in parser");
    expect(json.items).toHaveLength(1);
    expect(json.items[0].category).toBe("Money");
    expect(json.items[0].amount).toBe(142);
  });

  it("returns a sample receipt notice for a photo with no text", async () => {
    vi.stubEnv("AI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const response = await POST(
      post({ imageDataUrl: "data:image/png;base64,AAAA", now: "2026-12-24T03:00:00.000Z", utcOffsetMinutes: 300 }),
    );
    const json = (await response.json()) as ParseOutcome;
    expect(json.engine).toBe("mock");
    expect(json.notice).toContain("sample receipt");
    expect(json.items).toHaveLength(4);
  });

  it("rejects bad input with a 400 instead of failing", async () => {
    const broken = await POST(post("{not valid json"));
    expect(broken.status).toBe(400);
    const empty = await POST(post({ text: "   " }));
    expect(empty.status).toBe(400);
    const badImage = await POST(post({ imageDataUrl: "not-a-data-url" }));
    expect(badImage.status).toBe(400);
    const tooLong = await POST(post({ text: "x".repeat(8001) }));
    expect(tooLong.status).toBe(400);
  });
});

describe("POST /api/parse with an AI key", () => {
  it("uses the user's local date and strict JSON schema for the AI request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T03:00:00.000Z"));
    vi.stubEnv("AI_API_KEY", "test-key");
    vi.stubEnv("AI_BASE_URL", "https://ai.example.test/v1");
    vi.stubEnv("AI_MODEL", "test-model");
    const fetchMock = vi.fn().mockResolvedValue(aiResponse());
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(
      post({
        text: "Electric bill $142 due Friday",
        now: "2026-12-24T03:00:00.000Z",
        utcOffsetMinutes: 300,
      }),
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as ParseOutcome;
    expect(json.engine).toBe("ai");
    expect(json.items).toHaveLength(1);
    expect(json.items[0].title).toBe("Electric bill");
    expect(json.items[0].amount).toBe(142);
    expect(new Date(json.items[0].dueAt as string).toISOString()).toBe("2026-12-26T04:59:59.000Z");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://ai.example.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    const body = JSON.parse(String(init.body)) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      response_format: { type: string; json_schema?: { strict: boolean } };
    };
    expect(body.model).toBe("test-model");
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema?.strict).toBe(true);
    const system = body.messages[0].content;
    expect(system).toContain("Wednesday, December 23, 2026 at 10:00 PM (UTC-05:00)");
    expect(system).toContain("2026-12-24T23:59:59-05:00");
  });

  it("retries once with json_object when a provider rejects json_schema", async () => {
    vi.stubEnv("AI_API_KEY", "test-key");
    vi.stubEnv("AI_BASE_URL", "https://ai.example.test/v1");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "response_format unsupported" }), { status: 400 }))
      .mockResolvedValueOnce(aiResponse());
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(post({ text: "Electric bill $142 due Friday" }));
    expect(response.status).toBe(200);
    const json = (await response.json()) as ParseOutcome;
    expect(json.engine).toBe("ai");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body)) as {
      response_format: { type: string };
    };
    expect(secondBody.response_format.type).toBe("json_object");
  });

  it("falls back to the built-in parser when the AI call fails", async () => {
    vi.stubEnv("AI_API_KEY", "test-key");
    vi.stubEnv("AI_BASE_URL", "https://ai.example.test/v1");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("server down", { status: 500 })));

    const response = await POST(post({ text: "Buy furnace filter at Home Depot" }));
    expect(response.status).toBe(200);
    const json = (await response.json()) as ParseOutcome;
    expect(json.engine).toBe("mock");
    expect(json.notice).toContain("AI parser was not available");
    expect(json.items[0].category).toBe("Errand");
    expect(json.items[0].locationHint).toBe("Home Depot");
  });

  it("falls back when the AI response is not valid JSON", async () => {
    vi.stubEnv("AI_API_KEY", "test-key");
    vi.stubEnv("AI_BASE_URL", "https://ai.example.test/v1");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: "sorry, I cannot do that" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const response = await POST(post({ text: "Milk expires tomorrow" }));
    const json = (await response.json()) as ParseOutcome;
    expect(json.engine).toBe("mock");
    expect(json.items[0].title).toBe("Milk");
  });

  it("limits repeated AI parses per client while leaving other clients alone", async () => {
    vi.stubEnv("AI_API_KEY", "test-key");
    vi.stubEnv("AI_BASE_URL", "https://ai.example.test/v1");
    const fetchMock = vi.fn().mockImplementation(async () => aiResponse());
    vi.stubGlobal("fetch", fetchMock);
    const headers = { "x-forwarded-for": "203.0.113.9, 10.0.0.1" };

    for (let index = 0; index < 20; index += 1) {
      const response = await POST(post({ text: "Electric bill $142 due Friday" }, headers));
      expect(response.status).toBe(200);
    }
    const blocked = await POST(post({ text: "Electric bill $142 due Friday" }, headers));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(20);

    const otherClient = await POST(
      post({ text: "Electric bill $142 due Friday" }, { "x-forwarded-for": "203.0.113.10" }),
    );
    expect(otherClient.status).toBe(200);
  });

  it("handles fenced JSON responses and drops invalid items", async () => {
    vi.stubEnv("AI_API_KEY", "test-key");
    const config = getAiConfig();
    expect(config).not.toBeNull();
    const fenced = "```json\n" + JSON.stringify({ items: [AI_ITEM, { title: "", category: "Nope" }] }) + "\n```";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: fenced } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const items = await parseWithAi(config!, {
      text: "Electric bill $142 due Friday",
      imageDataUrl: null,
      now: new Date("2026-12-24T03:00:00.000Z"),
    });
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Electric bill");
  });
});

describe("CORS for the mobile wrapper", () => {
  it("allows only configured origins", async () => {
    vi.stubEnv("PARSE_ALLOWED_ORIGINS", "capacitor://localhost, https://app.example");
    const allowed = await OPTIONS(
      new Request("http://localhost/api/parse", { method: "OPTIONS", headers: { Origin: "capacitor://localhost" } }),
    );
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("capacitor://localhost");
    expect(allowed.headers.get("Access-Control-Allow-Methods")).toContain("POST");

    const denied = await OPTIONS(
      new Request("http://localhost/api/parse", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }),
    );
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("adds the CORS header to POST responses for allowed origins", async () => {
    vi.stubEnv("PARSE_ALLOWED_ORIGINS", "capacitor://localhost");
    vi.stubEnv("AI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const response = await POST(
      post({ text: "Milk expires tomorrow" }, { Origin: "capacitor://localhost" }),
    );
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("capacitor://localhost");
  });
});

describe("client parseDump fallbacks", () => {
  const NOW = new Date(2026, 11, 23, 9, 0, 0);

  it("uses the local mock parser for photos in a static build and explains the sample", async () => {
    vi.stubEnv("NEXT_PUBLIC_STATIC_BUILD", "1");
    vi.stubEnv("NEXT_PUBLIC_PARSE_API_URL", "");
    const outcome = await parseDump({ imageDataUrl: "data:image/png;base64,AAAA" }, { now: NOW });
    expect(outcome.engine).toBe("mock");
    expect(outcome.items).toHaveLength(4);
    expect(outcome.notice).toContain("sample receipt");
  });

  it("re-runs mock results on the client clock when the server has a different timezone", async () => {
    vi.stubEnv("NEXT_PUBLIC_STATIC_BUILD", "");
    vi.stubEnv("NEXT_PUBLIC_PARSE_API_URL", "");
    const serverMock: ParseOutcome = {
      engine: "mock",
      notice: "No AI key is configured on the server, so Daystack used its built-in parser.",
      items: [
        normalizeDraft({
          title: "Wrong-date bill",
          category: "Money",
          nextAction: "Pay it",
          dueAt: "2020-01-01T23:59:59.000Z",
          expiresAt: null,
          amount: 142,
          effortMins: 4,
          locationHint: null,
          repeatCycle: "monthly",
          quantity: 1,
          confidence: 0.9,
        })!,
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(serverMock), { status: 200, headers: { "Content-Type": "application/json" } }),
      ),
    );
    const outcome = await parseDump({ text: "Electric bill $142 due Friday" }, { now: NOW });
    expect(outcome.engine).toBe("mock");
    expect(outcome.notice).toContain("built-in parser");
    expect(outcome.items[0].title).toBe("Electric bill");
    expect(outcome.items[0].dueAt).not.toBe("2020-01-01T23:59:59.000Z");
    const due = new Date(outcome.items[0].dueAt as string);
    expect(due.getDay()).toBe(5);
    expect(due.getDate()).toBe(25);
    expect(due.getMonth()).toBe(11);
  });

  it("throws a clear error when there is nothing to parse", async () => {
    await expect(parseDump({ text: "   " })).rejects.toThrow(/Add a note or a photo/);
  });
});

describe("local storage validation", () => {
  const NOW = new Date(2026, 11, 23, 9, 0, 0);

  it("round-trips valid stored data", () => {
    const items: Item[] = createSeedItems(NOW);
    const reset = { weekKey: "2026-12-21", done: ["bills", "meals"] };
    const parsed = parsePersisted(serializePersisted({ items, reset }), NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.items).toHaveLength(items.length);
    expect(parsed?.items.find((item) => item.id === SEED_IDS.milk)?.title).toBe("Milk");
    expect(parsed?.reset).toEqual(reset);
  });

  it("drops corrupt records instead of crashing", () => {
    expect(parsePersisted(null, NOW)).toBeNull();
    expect(parsePersisted("{broken", NOW)).toBeNull();
    expect(parsePersisted(JSON.stringify({ version: 1, items: [{ title: "Missing fields" }] }), NOW)).toBeNull();
    expect(parsePersisted(JSON.stringify({ version: 99, items: [], reset: emptyReset(NOW) }), NOW)).toBeNull();
  });

  it("starts a fresh checklist when the stored week is old", () => {
    const items = createSeedItems(NOW);
    const parsed = parsePersisted(
      serializePersisted({ items, reset: { weekKey: "2026-12-14", done: ["bills"] } }),
      NOW,
    );
    expect(parsed?.reset.weekKey).toBe("2026-12-21");
    expect(parsed?.reset.done).toEqual([]);
  });

  it("exports a dated, readable backup that restores through the backup schema", () => {
    expect(backupFilename(NOW)).toBe("daystack-backup-2026-12-23.json");
    const items = createSeedItems(NOW);
    const reset = { weekKey: "2026-12-21", done: ["bills", "meals"] };
    const raw = serializeBackup({ items, reset }, NOW);
    expect(raw).toContain(`\n  "version": ${BACKUP_VERSION},`);
    const json = JSON.parse(raw) as { exportedAt: string };
    expect(Number.isNaN(new Date(json.exportedAt).getTime())).toBe(false);
    const parsed = parseBackup(raw, NOW);
    expect(parsed?.items).toHaveLength(items.length);
    expect(parsed?.items.find((item) => item.id === SEED_IDS.milk)?.title).toBe("Milk");
    expect(parsed?.reset).toEqual(reset);
  });

  it("resets a stale checklist from a backup and rejects files that are not backups", () => {
    const raw = serializeBackup({ items: [], reset: { weekKey: "2026-12-07", done: ["bills"] } }, NOW);
    const parsed = parseBackup(raw, NOW);
    expect(parsed?.reset.weekKey).toBe("2026-12-21");
    expect(parsed?.reset.done).toEqual([]);
    expect(BACKUP_MAX_BYTES).toBe(5_000_000);
    expect(parseBackup(JSON.stringify({ version: 1, items: "not-an-array" }), NOW)).toBeNull();
  });

  it("rejects duplicate item ids and invalid export dates", () => {
    const items = createSeedItems(NOW);
    const duplicate = [items[0], { ...items[1], id: items[0].id }];
    const duplicated = serializeBackup({ items: duplicate, reset: emptyReset(NOW) }, NOW);
    expect(parseBackup(duplicated, NOW)).toBeNull();

    const badDate = JSON.stringify({
      version: 1,
      exportedAt: "not-a-date",
      items: [],
      reset: emptyReset(NOW),
    });
    expect(parseBackup(badDate, NOW)).toBeNull();
  });
});
