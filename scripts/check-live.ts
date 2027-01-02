#!/usr/bin/env node
/**
 * Live route check for Daystack.
 *
 * Loads every page route on the live site with a fresh request, checks the
 * page title and route-specific heading, and fails if a route returns an error
 * or an empty page. It also checks the parse API (a valid reply or its
 * expected 400), the share-target redirect to /dump, and the security headers. Each request uses a
 * unique "live-check" query value and no-cache headers. It prints the route,
 * HTTP status, time, and size.
 *
 * Usage:
 *   npm run check:live
 *   npm run check:live -- --url https://your-daystack-host
 *
 * Exit codes:
 *   0  Every page and endpoint check passed
 *   1  At least one check failed
 *   2  Invalid command-line options
 */
import { pathToFileURL } from "node:url";

export const DEFAULT_LIVE_URL = "https://daystack.freebuff.site";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const LIVE_CHECK_HEADER = "Cache-Control";
export const LIVE_CHECK_QUERY = "live-check";
export const API_PARSE_PATH = "/api/parse";
export const SHARE_TARGET_PATH = "/share-target";

export interface LiveRoute {
  path: string;
  title: string;
  heading: string;
}

/** Every page route in the app, with its expected title and first heading. */
export const LIVE_ROUTES: readonly LiveRoute[] = [
  { path: "/", title: "Today", heading: "Today." },
  { path: "/dump", title: "Dump · Daystack", heading: "Get it out of your head." },
  { path: "/pantry", title: "Pantry · Daystack", heading: "Use it before you lose it." },
  { path: "/vault", title: "Vault · Daystack", heading: "Bills and renewals, counted down." },
  { path: "/week", title: "Week · Daystack", heading: "Seven days, one calm plan." },
  { path: "/search", title: "Search · Daystack", heading: "Every card, one search box." },
  { path: "/settings", title: "Settings · Daystack", heading: "Reminders, sorted." },
];

export type LiveCheckKind = "page" | "api-parse" | "share-target" | "security";

export interface LiveEndpoint {
  path: string;
  kind: Exclude<LiveCheckKind, "page">;
}

/** Non-page checks run after the page routes. */
export const LIVE_ENDPOINTS: readonly LiveEndpoint[] = [
  { path: API_PARSE_PATH, kind: "api-parse" },
  { path: SHARE_TARGET_PATH, kind: "share-target" },
  { path: "/week", kind: "security" },
];

export interface LiveCheckOptions {
  url: string;
  timeoutMs: number;
  help: boolean;
}

export interface LiveRouteResult {
  path: string;
  kind: LiveCheckKind;
  title: string | null;
  heading: string | null;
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
    "Daystack live check",
    "",
    "Usage: npm run check:live -- [options]",
    "",
    "Loads every page route on the live site with a fresh request and checks its",
    "title and heading. Also checks POST /api/parse (a valid reply or its expected",
    "400) and GET /share-target (a redirect to /dump). Prints route, status, time,",
    "and result.",
    `Default base URL: ${DEFAULT_LIVE_URL}`,
    "",
    "Options:",
    "  --url <base>      Base URL to check (default: DAYSTACK_LIVE_URL or the live site)",
    "  --timeout <ms>    Per-check timeout from 1000 to 120000 ms (default: 15000)",
    "  -h, --help        Show this help",
    "",
    "Exit codes:",
    "  0  All page routes and endpoint checks passed",
    "  1  At least one check failed",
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

/** Reads the visible text inside the first h1 element. */
export function extractHeading(html: string): string {
  const match = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  if (!match) return "";
  return decodeEntities(match[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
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

/** Returns a failure reason, or null when the HTML is a real non-empty page with the expected heading. */
export function checkPageHtml(html: string, route: Pick<LiveRoute, "title" | "heading">): string | null {
  if (!html.trim()) return "Empty page";
  if (!/<title[\s>]/i.test(html) || !/<body[\s>]/i.test(html)) return "Empty page";
  const title = extractTitle(html);
  if (!title) return "Empty page";
  if (title !== route.title) return `Unexpected title "${title}"`;
  if (visibleTextLength(html) < 20) return "Empty page";
  const heading = extractHeading(html);
  if (!heading) return `Missing heading "${route.heading}"`;
  if (heading !== route.heading) {
    return `Unexpected heading "${heading}" (expected "${route.heading}")`;
  }
  return null;
}

function emptyResult(
  path: string,
  kind: LiveCheckKind,
  url: string,
  title: string | null,
  heading: string | null,
): LiveRouteResult {
  return {
    path,
    kind,
    title,
    heading,
    url,
    status: null,
    ok: false,
    durationMs: 0,
    bytes: 0,
    detail: "",
  };
}

function requestHeaders(accept: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    [LIVE_CHECK_HEADER]: "no-cache",
    Pragma: "no-cache",
    Accept: accept,
    "User-Agent": "Daystack-LiveCheck/1.0",
    ...extra,
  };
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
  const result = emptyResult(route.path, "page", url, route.title, route.heading);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      cache: "no-store",
      redirect: "follow",
      headers: requestHeaders("text/html,application/xhtml+xml"),
      signal: controller.signal,
    });
    result.status = response.status;
    const text = await response.text();
    result.bytes = new TextEncoder().encode(text).length;
    if (result.status < 200 || result.status >= 300) {
      result.detail = `HTTP ${result.status}`;
    } else {
      const contentType = response.headers.get("content-type") ?? "";
      const pageError = checkPageHtml(text, route);
      if (contentType && !/text\/html/i.test(contentType)) {
        result.detail = `Not HTML (${contentType})`;
      } else if (pageError) {
        result.detail = pageError;
      } else {
        result.ok = true;
        result.detail = "OK";
      }
    }
  } catch (error) {
    result.detail = controller.signal.aborted
      ? `Timed out after ${options.timeoutMs} ms`
      : `Network error: ${errorMessage(error)}`;
  } finally {
    clearTimeout(timer);
  }
  result.durationMs = Math.max(0, now() - started);
  return result;
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

const PARSE_CATEGORIES = new Set(["Food", "Home", "Money", "Errand", "People", "Other"]);

function isJsonResponse(response: Response): boolean {
  return /application\/json/i.test(response.headers.get("content-type") ?? "");
}

/** A 200 parse reply must carry an engine and up to 20 draft items with a title and category. */
function isValidParseReply(data: Record<string, unknown> | null): boolean {
  if (!data || (data.engine !== "ai" && data.engine !== "mock")) return false;
  if (!Array.isArray(data.items) || data.items.length > 20) return false;
  return data.items.every((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const item = value as Record<string, unknown>;
    return (
      typeof item.title === "string" &&
      item.title.trim().length > 0 &&
      item.title.length <= 160 &&
      typeof item.category === "string" &&
      PARSE_CATEGORIES.has(item.category)
    );
  });
}

/**
 * POSTs an empty JSON body to /api/parse. It passes on the expected 400
 * validation reply (a JSON error message) or on a valid 200 parse reply with
 * an engine and an items array.
 */
export async function checkApiParse(
  options: LiveCheckOptions,
  deps: LiveCheckDeps,
  token: string,
): Promise<LiveRouteResult> {
  const fetchImpl: FetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = deps.now ?? Date.now;
  const url = freshRouteUrl(options.url, API_PARSE_PATH, token);
  const started = now();
  const result = emptyResult(API_PARSE_PATH, "api-parse", url, null, null);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      cache: "no-store",
      redirect: "follow",
      headers: requestHeaders("application/json", { "Content-Type": "application/json" }),
      body: JSON.stringify({}),
      signal: controller.signal,
    });
    result.status = response.status;
    const text = await response.text();
    result.bytes = new TextEncoder().encode(text).length;
    if (result.status === 400) {
      const data = parseJsonObject(text);
      if (isJsonResponse(response) && data && typeof data.error === "string" && data.error.trim()) {
        result.ok = true;
        result.detail = "OK (expected 400)";
      } else {
        result.detail = "Invalid 400 reply (missing JSON error)";
      }
    } else if (result.status === 200) {
      const data = parseJsonObject(text);
      if (isJsonResponse(response) && isValidParseReply(data)) {
        result.ok = true;
        result.detail = "OK (parse reply)";
      } else {
        result.detail = "Invalid parse reply (need engine and valid items)";
      }
    } else {
      result.detail = `HTTP ${result.status}`;
    }
  } catch (error) {
    result.detail = controller.signal.aborted
      ? `Timed out after ${options.timeoutMs} ms`
      : `Network error: ${errorMessage(error)}`;
  } finally {
    clearTimeout(timer);
  }
  result.durationMs = Math.max(0, now() - started);
  return result;
}

/** Returns the first missing protection, or null when all are there. */
export function checkSecurityHeaders(headers: Headers): string | null {
  const policy = headers.get("content-security-policy") ?? "";
  const scripts = /(?:^|;)\s*script-src ([^;]*)/.exec(policy)?.[1] ?? "";
  if (!/(?:^|;)\s*default-src 'self'(?:;|$)/.test(policy)) return "No content security policy";
  // Without a hash, 'unsafe-inline' would count and any injected script could run.
  if (!/'sha256-/.test(scripts)) return "The policy has no script hashes";
  if (/'unsafe-eval'|\*|https?:/.test(scripts)) return "The policy allows outside scripts";
  if (!/(?:^|;)\s*connect-src 'self'/.test(policy)) return "The policy allows outside connections";
  if (!/(?:^|;)\s*frame-ancestors 'self'/.test(policy)) return "Any site may show the app in a frame";
  return headers.get("x-content-type-options") === "nosniff" ? null : "No nosniff header";
}

/** Requests one page and checks the headers that keep other code and sites out. */
export async function checkSecurity(path: string, options: LiveCheckOptions, deps: LiveCheckDeps, token: string): Promise<LiveRouteResult> {
  const fetchImpl: FetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = deps.now ?? Date.now;
  const url = freshRouteUrl(options.url, path, token);
  const started = now();
  const result = emptyResult(path, "security", url, null, null);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      cache: "no-store",
      redirect: "follow",
      headers: requestHeaders("text/html"),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    result.status = response.status;
    result.bytes = new TextEncoder().encode(await response.text()).length;
    const problem = checkSecurityHeaders(response.headers);
    result.ok = problem === null;
    result.detail = problem ?? "OK (security headers)";
  } catch (error) {
    result.detail = `Network error: ${errorMessage(error)}`;
  }
  result.durationMs = Math.max(0, now() - started);
  return result;
}

/**
 * Requests /share-target without following the redirect. It passes when the
 * route redirects to /dump on the same site.
 */
export async function checkShareTarget(
  options: LiveCheckOptions,
  deps: LiveCheckDeps,
  token: string,
): Promise<LiveRouteResult> {
  const fetchImpl: FetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = deps.now ?? Date.now;
  const url = freshRouteUrl(options.url, SHARE_TARGET_PATH, token);
  const started = now();
  const result = emptyResult(SHARE_TARGET_PATH, "share-target", url, null, null);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      cache: "no-store",
      redirect: "manual",
      headers: requestHeaders("text/html,application/xhtml+xml"),
      signal: controller.signal,
    });
    result.status = response.status;
    const text = await response.text();
    result.bytes = new TextEncoder().encode(text).length;
    if (result.status >= 300 && result.status < 400) {
      const location = response.headers.get("location");
      let target: URL | null = null;
      try {
        target = location ? new URL(location, `${normalizeBaseUrl(options.url)}/`) : null;
      } catch {
        target = null;
      }
      const base = new URL(normalizeBaseUrl(options.url));
      if (!target) {
        result.detail = "Redirect has no location";
      } else if (target.origin !== base.origin) {
        result.detail = `Redirects off-site to ${target.origin}, not /dump`;
      } else if (target.pathname !== "/dump") {
        result.detail = `Redirects to ${target.pathname}, not /dump`;
      } else {
        result.ok = true;
        result.detail = "OK (redirects to /dump)";
      }
    } else if (result.status >= 200 && result.status < 300) {
      result.detail = `Expected redirect to /dump (HTTP ${result.status})`;
    } else {
      result.detail = `HTTP ${result.status}`;
    }
  } catch (error) {
    result.detail = controller.signal.aborted
      ? `Timed out after ${options.timeoutMs} ms`
      : `Network error: ${errorMessage(error)}`;
  } finally {
    clearTimeout(timer);
  }
  result.durationMs = Math.max(0, now() - started);
  return result;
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
    results.push(await checkRoute(LIVE_ROUTES[index], options, deps, `${baseToken}-page-${index}`));
  }
  results.push(await checkApiParse(options, deps, `${baseToken}-api`));
  results.push(await checkShareTarget(options, deps, `${baseToken}-share`));
  results.push(await checkSecurity("/week", options, deps, `${baseToken}-security`));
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
  return `${result.path.padEnd(13)} ${status.padStart(5)}  ${time.padStart(8)}  ${`${result.bytes} B`.padStart(10)}  ${result.detail}`;
}

export function formatReport(summary: LiveCheckSummary): string {
  const lines = [
    `Daystack live check — ${summary.url}`,
    "Route          Status     Time       Bytes  Result",
    ...summary.results.map(formatRouteLine),
  ];
  if (summary.failed === 0) {
    lines.push(
      `Result: PASSED — ${summary.passed} checks passed (${LIVE_ROUTES.length} page routes, ${LIVE_ENDPOINTS.length} endpoints).`,
    );
  } else {
    lines.push(`Result: FAILED — ${summary.failed} of ${summary.results.length} checks failed.`);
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
