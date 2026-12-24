#!/usr/bin/env node
/**
 * Live route check for Daystack.
 *
 * Loads every page route on the live site with a fresh request, then fails if a
 * route returns an error or an empty page. Each request uses a unique
 * "live-check" query value and no-cache headers, so the check never relies on a
 * browser cache. It prints the route, the HTTP status, the time, and the size.
 *
 * Usage:
 *   npm run check:live
 *   npm run check:live -- --url https://your-daystack-host
 *
 * Exit codes:
 *   0  Every route returned a non-empty HTML page with the expected title
 *   1  At least one route failed
 *   2  Invalid command-line options
 */
import { pathToFileURL } from "node:url";

export const DEFAULT_LIVE_URL = "https://daystack.freebuff.site";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const LIVE_CHECK_HEADER = "Cache-Control";
export const LIVE_CHECK_QUERY = "live-check";

export interface LiveRoute {
  path: string;
  title: string;
}

/** Every page route in the app. API and share-target routes are not pages. */
export const LIVE_ROUTES: readonly LiveRoute[] = [
  { path: "/", title: "Today" },
  { path: "/dump", title: "Dump · Daystack" },
  { path: "/pantry", title: "Pantry · Daystack" },
  { path: "/vault", title: "Vault · Daystack" },
  { path: "/week", title: "Week · Daystack" },
  { path: "/search", title: "Search · Daystack" },
  { path: "/settings", title: "Settings · Daystack" },
];

export interface LiveCheckOptions {
  url: string;
  timeoutMs: number;
  help: boolean;
}

export interface LiveRouteResult {
  path: string;
  title: string;
  url: string;
  status: number | null;
  ok: boolean;
  durationMs: number;
  bytes: number;
  detail: string;
}

export interface LiveCheckSummary {
  url: string;
  results: LiveRouteResult[];
  passed: number;
  failed: number;
  exitCode: 0 | 1;
}

export type FetchImpl = (input: string, init: RequestInit) => Promise<Response>;

export interface LiveCheckDeps {
  fetchImpl?: FetchImpl;
  now?: () => number;
  token?: () => string;
  log?: (line: string) => void;
  errorLog?: (line: string) => void;
  env?: Record<string, string | undefined>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Normalizes a base URL and rejects values that are not http(s) URLs. */
export function normalizeBaseUrl(raw: string): string {
  const value = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("--url needs a full http or https URL, for example https://daystack.freebuff.site.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("--url must start with http:// or https://.");
  }
  return parsed.origin;
}

/** Adds a unique query value so every route check is a fresh request. */
export function freshRouteUrl(baseUrl: string, path: string, token: string): string {
  const url = new URL(path, `${normalizeBaseUrl(baseUrl)}/`);
  url.searchParams.set(LIVE_CHECK_QUERY, token);
  return url.toString();
}

/** Parse CLI flags. DAYSTACK_LIVE_URL is used when --url is absent. */
export function parseArgs(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
): LiveCheckOptions {
  let url = (env.DAYSTACK_LIVE_URL || "").trim() || DEFAULT_LIVE_URL;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--url" || arg.startsWith("--url=")) {
      const value = arg === "--url" ? argv[index + 1] : arg.slice("--url=".length);
      if (arg === "--url") index += 1;
      if (!value || value.startsWith("--")) {
        throw new Error("--url needs a base URL, for example https://daystack.freebuff.site.");
      }
      url = normalizeBaseUrl(value);
      continue;
    }
    if (arg === "--timeout" || arg.startsWith("--timeout=")) {
      const raw = arg === "--timeout" ? argv[index + 1] : arg.slice("--timeout=".length);
      if (arg === "--timeout") index += 1;
      const parsed = Number(raw);
      if (!raw || !Number.isFinite(parsed) || parsed < 1000 || parsed > 120_000) {
        throw new Error("--timeout needs milliseconds between 1000 and 120000.");
      }
      timeoutMs = Math.round(parsed);
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  return { url: normalizeBaseUrl(url), timeoutMs, help };
}

export function helpText(): string {
  return [
    "Daystack live route check",
    "",
    "Usage: npm run check:live -- [options]",
    "",
    "Loads every page route on the live site with a fresh request and fails if a",
    "route returns an error or an empty page. Prints route, status, and time.",
    `Default base URL: ${DEFAULT_LIVE_URL}`,
    "",
    "Options:",
    "  --url <base>      Base URL to check (default: DAYSTACK_LIVE_URL or the live site)",
    "  --timeout <ms>    Per-route timeout from 1000 to 120000 ms (default: 15000)",
    "  -h, --help        Show this help",
    "",
    "Exit codes:",
    "  0  All routes returned a non-empty page with the expected title",
    "  1  At least one route returned an error or an empty page",
    "  2  Invalid command-line options",
  ].join("\n");
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'");
}

/** Reads the text inside the first title element. */
export function extractTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return "";
  return decodeEntities(match[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

/** Counts visible text characters after removing scripts, styles, and markup. */
export function visibleTextLength(html: string): number {
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const source = body ? body[1] : html;
  const cleaned = source
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<template\b[\s\S]*?<\/template>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|#x27);/gi, " ");
  return cleaned.replace(/\s+/g, " ").trim().length;
}

/** Returns a failure reason, or null when the HTML is a real non-empty page. */
export function checkPageHtml(html: string, route: LiveRoute): string | null {
  if (!html.trim()) return "Empty page";
  if (!/<title[\s>]/i.test(html) || !/<body[\s>]/i.test(html)) return "Empty page";
  const title = extractTitle(html);
  if (!title) return "Empty page";
  if (title !== route.title) return `Unexpected title "${title}"`;
  if (visibleTextLength(html) < 20) return "Empty page";
  return null;
}

export async function checkRoute(
  route: LiveRoute,
  options: LiveCheckOptions,
  deps: LiveCheckDeps,
  token: string,
): Promise<LiveRouteResult> {
  const fetchImpl: FetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = deps.now ?? Date.now;
  const url = freshRouteUrl(options.url, route.path, token);
  const started = now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  let status: number | null = null;
  let bytes = 0;
  let detail = "";
  let ok = false;
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      cache: "no-store",
      redirect: "follow",
      headers: {
        [LIVE_CHECK_HEADER]: "no-cache",
        Pragma: "no-cache",
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "Daystack-LiveCheck/1.0",
      },
      signal: controller.signal,
    });
    status = response.status;
    const text = await response.text();
    bytes = new TextEncoder().encode(text).length;
    if (status < 200 || status >= 300) {
      detail = `HTTP ${status}`;
    } else {
      const contentType = response.headers.get("content-type") ?? "";
      const pageError = checkPageHtml(text, route);
      if (contentType && !/text\/html/i.test(contentType)) {
        detail = `Not HTML (${contentType})`;
      } else if (pageError) {
        detail = pageError;
      } else {
        ok = true;
        detail = "OK";
      }
    }
  } catch (error) {
    if (controller.signal.aborted) {
      detail = `Timed out after ${options.timeoutMs} ms`;
    } else {
      detail = `Network error: ${errorMessage(error)}`;
    }
  } finally {
    clearTimeout(timer);
  }
  return {
    path: route.path,
    title: route.title,
    url,
    status,
    ok,
    durationMs: Math.max(0, now() - started),
    bytes,
    detail,
  };
}

export async function runLiveCheck(
  options: LiveCheckOptions,
  deps: LiveCheckDeps = {},
): Promise<LiveCheckSummary> {
  const baseToken =
    deps.token?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const results: LiveRouteResult[] = [];
  for (let index = 0; index < LIVE_ROUTES.length; index += 1) {
    const route = LIVE_ROUTES[index];
    results.push(await checkRoute(route, options, deps, `${baseToken}-${index}`));
  }
  const passed = results.filter((result) => result.ok).length;
  const failed = results.length - passed;
  return {
    url: normalizeBaseUrl(options.url),
    results,
    passed,
    failed,
    exitCode: failed === 0 ? 0 : 1,
  };
}

export function formatRouteLine(result: LiveRouteResult): string {
  const status = result.status === null ? "ERR" : String(result.status);
  const time = `${(result.durationMs / 1000).toFixed(2)}s`;
  return `${result.path.padEnd(10)} ${status.padStart(5)}  ${time.padStart(8)}  ${`${result.bytes} B`.padStart(10)}  ${result.detail}`;
}

export function formatReport(summary: LiveCheckSummary): string {
  const lines = [
    `Daystack live check — ${summary.url}`,
    "Route      Status     Time       Bytes  Result",
    ...summary.results.map(formatRouteLine),
  ];
  if (summary.failed === 0) {
    lines.push(`Result: PASSED — ${summary.passed} routes loaded with fresh requests.`);
  } else {
    lines.push(`Result: FAILED — ${summary.failed} of ${summary.results.length} routes failed.`);
  }
  return lines.join("\n");
}

export async function main(argv: string[] = process.argv.slice(2), deps: LiveCheckDeps = {}): Promise<number> {
  const log = deps.log ?? ((line: string) => console.log(line));
  const errorLog = deps.errorLog ?? ((line: string) => console.error(line));
  let options: LiveCheckOptions;
  try {
    options = parseArgs(argv, deps.env ?? process.env);
  } catch (error) {
    errorLog(`Error: ${errorMessage(error)}`);
    errorLog("Run with --help for usage.");
    return 2;
  }
  if (options.help) {
    log(helpText());
    return 0;
  }
  try {
    const summary = await runLiveCheck(options, deps);
    log(formatReport(summary));
    return summary.exitCode;
  } catch (error) {
    errorLog(`Error: ${errorMessage(error)}`);
    return 2;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
