#!/usr/bin/env node
/**
 * Live AI parser smoke test for Daystack.
 *
 * Calls a running Daystack server's POST /api/parse route with a sample text
 * note and with public/demo-receipt.png. Passes only when the server answers
 * with engine "ai" and schema-valid cards for the request. If the server has no
 * AI key configured, the script reports SKIP and exits 0 unless --require-ai is set.
 *
 * Usage:
 *   npm run smoke:ai
 *   npm run smoke:ai -- --url https://your-daystack-host --require-ai
 *
 * The script never sends or uses the AI key. The key stays on the server.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

export const DEFAULT_SMOKE_URL = "http://localhost:3000";
export const DEFAULT_TIMEOUT_MS = 45_000;
export const TEXT_SAMPLE =
  "Electric bill $142 due Friday, milk expires tomorrow, and buy furnace filter at Home Depot";
export const NO_KEY_NOTICE = "No AI key is configured";

const SMOKE_ENV_KEYS = ["DAYSTACK_SMOKE_URL", "NEXT_PUBLIC_PARSE_API_URL"] as const;
const PHOTO_TERMS = ["milk", "egg", "chicken", "spinach"];
const CATEGORIES = new Set(["Food", "Home", "Money", "Errand", "People", "Other"]);
const REPEAT_CYCLES = new Set([
  "none",
  "daily",
  "weekly",
  "biweekly",
  "monthly",
  "quarterly",
  "biannual",
  "yearly",
]);

export interface SmokeOptions {
  url: string;
  textOnly: boolean;
  requireAi: boolean;
  timeoutMs: number;
  help: boolean;
}

export interface ItemSummary {
  title: string;
  category: string;
  amount: number | null;
  hasExpiry: boolean;
}

export interface OutcomeInspection {
  kind: "pass" | "no-key" | "fallback" | "invalid";
  detail: string;
  items: ItemSummary[];
}

export interface SmokeCheckResult {
  name: "text" | "photo";
  status: "pass" | "skip" | "fail";
  detail: string;
}

export interface SmokeResult {
  status: "passed" | "skipped" | "failed";
  exitCode: 0 | 1;
  endpoint: string;
  checks: SmokeCheckResult[];
}

export interface SmokeDeps {
  fetchImpl?: (input: string, init: RequestInit) => Promise<Response>;
  now?: () => Date;
  imageDataUrl?: string;
}

interface ParseRequest {
  text?: string;
  imageDataUrl?: string;
  now: string;
  utcOffsetMinutes: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDateString(value: unknown): boolean {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function formatAmount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function describeItems(items: ItemSummary[]): string {
  return items
    .map((item) => (item.amount !== null && item.amount > 0 ? `${item.title} ($${formatAmount(item.amount)})` : item.title))
    .join(", ");
}

/** Parse CLI flags. Environment variables are used only for the target URL. */
export function parseArgs(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
): SmokeOptions {
  const envUrl = (env.DAYSTACK_SMOKE_URL || env.NEXT_PUBLIC_PARSE_API_URL || "").trim();
  let url = envUrl || DEFAULT_SMOKE_URL;
  let textOnly = false;
  let requireAi = false;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--text-only") {
      textOnly = true;
      continue;
    }
    if (arg === "--require-ai") {
      requireAi = true;
      continue;
    }
    if (arg === "--url" || arg.startsWith("--url=")) {
      const value = arg === "--url" ? argv[index + 1] : arg.slice("--url=".length);
      if (arg === "--url") index += 1;
      if (!value || value.startsWith("--")) {
        throw new Error("--url needs a base URL, for example http://localhost:3000.");
      }
      url = value.trim();
      continue;
    }
    if (arg === "--timeout" || arg.startsWith("--timeout=")) {
      const raw = arg === "--timeout" ? argv[index + 1] : arg.slice("--timeout=".length);
      if (arg === "--timeout") index += 1;
      const parsed = Number(raw);
      if (!raw || !Number.isFinite(parsed) || parsed < 1000 || parsed > 300_000) {
        throw new Error("--timeout needs milliseconds between 1000 and 300000.");
      }
      timeoutMs = Math.round(parsed);
      continue;
    }
    throw new Error(`Unknown option: ${arg}. Run with --help for usage.`);
  }

  return { url, textOnly, requireAi, timeoutMs, help };
}

/** Accept a base URL or a full /api/parse URL and return the parse endpoint. */
export function endpointFor(target: string): string {
  let parsed: URL;
  try {
    parsed = new URL(target.trim());
  } catch {
    throw new Error(`"${target}" is not a valid URL. Use a base URL such as http://localhost:3000.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("The smoke-test URL must start with http:// or https://.");
  }
  const clean = target.trim().replace(/\/+$/, "");
  return /\/api\/parse$/i.test(clean) ? clean : `${clean}/api/parse`;
}

/**
 * Classify a /api/parse response. Only engine "ai" with valid cards passes.
 * A mock response is either a clean skip (server has no key) or a failure
 * (the key is set but the provider call failed and the route fell back).
 */
export function inspectOutcome(payload: unknown): OutcomeInspection {
  if (!isRecord(payload)) {
    return { kind: "invalid", detail: "The server response was not a JSON object.", items: [] };
  }

  const notice = typeof payload.notice === "string" ? payload.notice : "";
  if (payload.engine === "mock") {
    if (notice.includes(NO_KEY_NOTICE)) {
      return {
        kind: "no-key",
        detail: "The server has no AI key configured. Add AI_API_KEY or OPENAI_API_KEY to the server environment and run again.",
        items: [],
      };
    }
    return {
      kind: "fallback",
      detail: notice || 'The server returned engine "mock" instead of "ai".',
      items: [],
    };
  }

  if (payload.engine !== "ai") {
    return {
      kind: "invalid",
      detail: `The server returned an unknown engine: ${JSON.stringify(payload.engine)}.`,
      items: [],
    };
  }

  if (!Array.isArray(payload.items)) {
    return { kind: "invalid", detail: 'engine is "ai" but items is not an array.', items: [] };
  }
  if (payload.items.length === 0) {
    return { kind: "invalid", detail: 'engine is "ai" but the result has no cards.', items: [] };
  }
  if (payload.items.length > 12) {
    return {
      kind: "invalid",
      detail: `engine is "ai" but the result has ${payload.items.length} cards, above the 12-card cap.`,
      items: [],
    };
  }

  const problems: string[] = [];
  const items: ItemSummary[] = [];

  payload.items.forEach((raw, index) => {
    const label = `card ${index + 1}`;
    if (!isRecord(raw)) {
      problems.push(`${label} is not an object`);
      return;
    }
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) problems.push(`${label} has no title`);
    if (typeof raw.category !== "string" || !CATEGORIES.has(raw.category)) {
      problems.push(`${label} has an unknown category`);
    }
    if (typeof raw.nextAction !== "string" || !raw.nextAction.trim()) {
      problems.push(`${label} has no nextAction`);
    }
    if (raw.dueAt !== null && raw.dueAt !== undefined && !isDateString(raw.dueAt)) {
      problems.push(`${label} has an invalid dueAt`);
    }
    if (raw.expiresAt !== null && raw.expiresAt !== undefined && !isDateString(raw.expiresAt)) {
      problems.push(`${label} has an invalid expiresAt`);
    }
    if (
      raw.amount !== null &&
      raw.amount !== undefined &&
      !(typeof raw.amount === "number" && Number.isFinite(raw.amount) && raw.amount >= 0)
    ) {
      problems.push(`${label} has an invalid amount`);
    }
    if (
      raw.effortMins !== undefined &&
      !(typeof raw.effortMins === "number" && Number.isFinite(raw.effortMins) && raw.effortMins > 0)
    ) {
      problems.push(`${label} has an invalid effortMins`);
    }
    if (
      raw.repeatCycle !== undefined &&
      (typeof raw.repeatCycle !== "string" || !REPEAT_CYCLES.has(raw.repeatCycle))
    ) {
      problems.push(`${label} has an unknown repeatCycle`);
    }
    if (
      raw.confidence !== undefined &&
      !(
        typeof raw.confidence === "number" &&
        Number.isFinite(raw.confidence) &&
        raw.confidence >= 0 &&
        raw.confidence <= 1
      )
    ) {
      problems.push(`${label} has an invalid confidence`);
    }
    if (
      raw.quantity !== undefined &&
      !(typeof raw.quantity === "number" && Number.isFinite(raw.quantity) && raw.quantity >= 0)
    ) {
      problems.push(`${label} has an invalid quantity`);
    }
    if (
      raw.estimatedValue !== null &&
      raw.estimatedValue !== undefined &&
      !(
        typeof raw.estimatedValue === "number" &&
        Number.isFinite(raw.estimatedValue) &&
        raw.estimatedValue >= 0
      )
    ) {
      problems.push(`${label} has an invalid estimatedValue`);
    }
    items.push({
      title: title || "(untitled)",
      category: typeof raw.category === "string" ? raw.category : "?",
      amount: typeof raw.amount === "number" && Number.isFinite(raw.amount) ? raw.amount : null,
      hasExpiry: typeof raw.expiresAt === "string" && raw.expiresAt.trim().length > 0,
    });
  });

  if (problems.length > 0) {
    const shown = problems.slice(0, 3).join("; ");
    const extra = problems.length > 3 ? ` (+${problems.length - 3} more)` : "";
    return {
      kind: "invalid",
      detail: `engine is "ai" but the cards failed validation: ${shown}${extra}.`,
      items: [],
    };
  }

  const count = items.length;
  return {
    kind: "pass",
    detail: `live AI returned ${count} ${count === 1 ? "card" : "cards"}: ${describeItems(items)}.`,
    items,
  };
}

export function demoReceiptPath(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "demo-receipt.png");
}

export function loadDemoReceiptDataUrl(receiptPath: string = demoReceiptPath()): string {
  const bytes = readFileSync(receiptPath);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

async function postParse(
  fetchImpl: (input: string, init: RequestInit) => Promise<Response>,
  endpoint: string,
  payload: ParseRequest,
  timeoutMs: number,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new Error(`request timed out after ${timeoutMs} ms. Is the server running at ${endpoint}?`);
    }
    throw new Error(`could not reach ${endpoint}: ${errorMessage(error)}`);
  }

  const raw = await response.text();
  if (!response.ok) {
    let detail = raw.trim().slice(0, 240) || `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error) detail = parsed.error;
    } catch {
      // Keep the plain-text response excerpt.
    }
    const retryAfter = response.headers.get("retry-after");
    throw new Error(`HTTP ${response.status}${retryAfter ? ` (Retry-After: ${retryAfter}s)` : ""}: ${detail}`);
  }
  if (!raw.trim()) throw new Error("The server returned an empty response.");
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error("The server returned a non-JSON response.");
  }
}

function finalizeResult(
  checks: SmokeCheckResult[],
  endpoint: string,
  options: SmokeOptions,
): SmokeResult {
  const failed = checks.some((check) => check.status === "fail");
  const skipped = checks.some((check) => check.status === "skip");
  let status: SmokeResult["status"];
  if (failed) status = "failed";
  else if (skipped) status = options.requireAi ? "failed" : "skipped";
  else status = "passed";
  return { status, exitCode: status === "failed" ? 1 : 0, endpoint, checks };
}

/**
 * Run the smoke test against a server. The text sample is checked first; the
 * demo receipt photo is checked second unless textOnly is set. The photo is
 * skipped when the server has no AI key.
 */
export async function runSmoke(options: SmokeOptions, deps: SmokeDeps = {}): Promise<SmokeResult> {
  const endpoint = endpointFor(options.url);
  const fetchImpl = deps.fetchImpl ?? ((input: string, init: RequestInit) => fetch(input, init));
  const now = deps.now ? deps.now() : new Date();
  const nowIso = now.toISOString();
  const utcOffsetMinutes = now.getTimezoneOffset();
  const checks: SmokeCheckResult[] = [];

  try {
    const payload = await postParse(
      fetchImpl,
      endpoint,
      { text: TEXT_SAMPLE, now: nowIso, utcOffsetMinutes },
      options.timeoutMs,
    );
    const outcome = inspectOutcome(payload);
    if (outcome.kind === "no-key") {
      checks.push({ name: "text", status: "skip", detail: outcome.detail });
      return finalizeResult(checks, endpoint, options);
    }
    if (outcome.kind === "fallback") {
      checks.push({
        name: "text",
        status: "fail",
        detail: `The server fell back to the built-in parser instead of using live AI: ${outcome.detail}`,
      });
      return finalizeResult(checks, endpoint, options);
    }
    if (outcome.kind === "invalid") {
      checks.push({ name: "text", status: "fail", detail: outcome.detail });
      return finalizeResult(checks, endpoint, options);
    }

    const hasBill = outcome.items.some(
      (item) => /electric|bill/i.test(item.title) && item.amount === 142,
    );
    const hasMilk = outcome.items.some(
      (item) => item.category === "Food" && /milk/i.test(item.title) && item.hasExpiry,
    );
    if (!hasBill || !hasMilk) {
      const missing = [
        !hasBill ? "a bill card named Electric bill with amount $142" : null,
        !hasMilk ? "a Food milk card with an expiry date" : null,
      ]
        .filter(Boolean)
        .join(" and ");
      checks.push({
        name: "text",
        status: "fail",
        detail: `live AI returned cards, but the sample facts were missing (${missing} not found): ${describeItems(outcome.items)}.`,
      });
      return finalizeResult(checks, endpoint, options);
    }
    checks.push({ name: "text", status: "pass", detail: outcome.detail });
  } catch (error) {
    checks.push({ name: "text", status: "fail", detail: errorMessage(error) });
    return finalizeResult(checks, endpoint, options);
  }

  if (!options.textOnly) {
    let imageDataUrl: string;
    try {
      imageDataUrl = deps.imageDataUrl ?? loadDemoReceiptDataUrl();
    } catch (error) {
      checks.push({
        name: "photo",
        status: "fail",
        detail: `could not read public/demo-receipt.png: ${errorMessage(error)}`,
      });
      return finalizeResult(checks, endpoint, options);
    }

    try {
      const payload = await postParse(
        fetchImpl,
        endpoint,
        { imageDataUrl, now: nowIso, utcOffsetMinutes },
        options.timeoutMs,
      );
      const outcome = inspectOutcome(payload);
      if (outcome.kind === "pass") {
        const foodWithExpiry = outcome.items.filter(
          (item) => item.category === "Food" && item.hasExpiry,
        ).length;
        const matchedTerms = PHOTO_TERMS.filter((term) =>
          outcome.items.some((item) => item.title.toLowerCase().includes(term)),
        );
        const missing: string[] = [];
        if (foodWithExpiry < 3) missing.push("at least 3 Food cards with expiry dates");
        if (matchedTerms.length < 2) {
          missing.push("at least 2 receipt items (milk, eggs, chicken, spinach)");
        }
        if (missing.length > 0) {
          checks.push({
            name: "photo",
            status: "fail",
            detail: `live vision AI returned cards, but they did not look like the demo receipt (${missing.join("; ")} missing): ${describeItems(outcome.items)}.`,
          });
        } else {
          checks.push({ name: "photo", status: "pass", detail: outcome.detail });
        }
      } else if (outcome.kind === "fallback") {
        checks.push({
          name: "photo",
          status: "fail",
          detail: `The photo request fell back to the sample receipt instead of using live vision AI: ${outcome.detail}`,
        });
      } else {
        checks.push({ name: "photo", status: "fail", detail: outcome.detail });
      }
    } catch (error) {
      checks.push({ name: "photo", status: "fail", detail: errorMessage(error) });
    }
  }

  return finalizeResult(checks, endpoint, options);
}

export function formatReport(result: SmokeResult, options: SmokeOptions): string {
  const lines = ["Daystack live AI parser smoke test", `Endpoint: ${result.endpoint}`, ""];
  for (const check of result.checks) {
    const label = check.status === "pass" ? "PASS" : check.status === "skip" ? "SKIP" : "FAIL";
    lines.push(`${label.padEnd(4)}  ${check.name.padEnd(5)}  ${check.detail}`);
  }
  lines.push("");

  if (result.status === "passed") {
    const total = result.checks.length;
    lines.push(`Result: PASSED (${total} ${total === 1 ? "check" : "checks"}).`);
  } else if (result.status === "skipped") {
    lines.push(
      "Result: SKIPPED. No live AI call was made. Add AI_API_KEY or OPENAI_API_KEY to the server environment and run again.",
    );
  } else if (options.requireAi && result.checks.some((check) => check.status === "skip")) {
    lines.push("Result: FAILED. --require-ai was set, but the server has no AI key configured.");
  } else {
    lines.push("Result: FAILED. Check the server logs and the AI_BASE_URL / AI_MODEL settings.");
  }
  return lines.join("\n");
}

export function helpText(): string {
  return [
    "Daystack live AI parser smoke test",
    "",
    "Usage: npm run smoke:ai -- [options]",
    "",
    "Calls POST <url>/api/parse on a running Daystack server with a sample note and",
    "public/demo-receipt.png. Passes only when the server uses live AI (engine \"ai\")",
    "for the requests it runs. The AI key stays on the server; this script never sends or uses it.",
    "",
    "Options:",
    "  --url <base>      Server base URL (default: DAYSTACK_SMOKE_URL, NEXT_PUBLIC_PARSE_API_URL, or http://localhost:3000)",
    "  --text-only       Skip the photo request (for text-only models or lower cost)",
    "  --require-ai      Exit 1 instead of skipping when the server has no AI key",
    "  --timeout <ms>    Per-request timeout in milliseconds (default: 45000)",
    "  -h, --help        Show this help",
    "",
    "Exit codes:",
    "  0  Passed, or skipped because the server has no AI key",
    "  1  Failed (AI fallback, invalid result, network error, or --require-ai with no key)",
    "  2  Invalid command-line options",
  ].join("\n");
}

/** Load only URL defaults from .env.local and .env. Keys and other values are ignored. */
export function loadEnvFiles(cwd: string = process.cwd()): void {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(cwd, name);
    if (!existsSync(file)) continue;
    try {
      const parsed = parseEnv(readFileSync(file, "utf8"));
      for (const key of SMOKE_ENV_KEYS) {
        if (process.env[key] === undefined && typeof parsed[key] === "string") {
          process.env[key] = parsed[key];
        }
      }
    } catch {
      // Ignore malformed env files; the script still works with defaults.
    }
  }
}

export interface CliDeps extends SmokeDeps {
  log?: (line: string) => void;
  errorLog?: (line: string) => void;
  env?: Record<string, string | undefined>;
}

export async function main(argv: string[] = process.argv.slice(2), deps: CliDeps = {}): Promise<number> {
  const log = deps.log ?? ((line: string) => console.log(line));
  const errorLog = deps.errorLog ?? ((line: string) => console.error(line));

  let options: SmokeOptions;
  try {
    options = parseArgs(argv, deps.env ?? process.env);
  } catch (error) {
    const message = errorMessage(error);
    errorLog(`Error: ${message}`);
    if (!message.includes("--help")) errorLog("Run with --help for usage.");
    return 2;
  }
  if (options.help) {
    log(helpText());
    return 0;
  }

  let result: SmokeResult;
  try {
    result = await runSmoke(options, deps);
  } catch (error) {
    errorLog(`Error: ${errorMessage(error)}`);
    return 2;
  }
  log(formatReport(result, options));
  return result.exitCode;
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  loadEnvFiles();
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
