import { NextResponse } from "next/server";
import { z } from "zod";
import { getAiConfig, parseWithAi } from "@/lib/ai-parse";
import { mockParseDump } from "@/lib/parser";
import type { ParseOutcome } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_IMAGE_CHARS = 9_000_000;
const AI_RATE_LIMIT = 20;
const AI_RATE_WINDOW_MS = 60_000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const requestSchema = z.object({
  text: z.string().max(8_000).optional().default(""),
  imageDataUrl: z
    .string()
    .max(MAX_IMAGE_CHARS)
    .refine((value) => /^data:image\/(?:png|jpe?g|webp|gif|heic|heif);base64,/i.test(value), {
      message: "Image must be a base64 image data URL.",
    })
    .nullable()
    .optional()
    .default(null),
  now: z
    .string()
    .refine((value) => !Number.isNaN(new Date(value).getTime()), { message: "Invalid timestamp." })
    .optional(),
  utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
});

function allowedOrigins(): string[] {
  return (process.env.PARSE_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = { Vary: "Origin" };
  if (origin && allowedOrigins().includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
  }
  return headers;
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request) });
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "local";
}

/** Best-effort per-instance rate limit for AI calls. Use a shared gateway limit for production. */
function takeRateLimit(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
  if (rateBuckets.size > 5000) {
    for (const [bucketKey, bucket] of rateBuckets) {
      if (bucket.resetAt <= now) rateBuckets.delete(bucketKey);
    }
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + AI_RATE_WINDOW_MS });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  bucket.count += 1;
  if (bucket.count > AI_RATE_LIMIT) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

function mockOutcome(
  input: { text: string; imageDataUrl: string | null },
  now: Date,
  notice: string,
): ParseOutcome {
  return {
    engine: "mock",
    items: mockParseDump(input, now),
    notice,
  };
}

export async function POST(request: Request) {
  const cors = corsHeaders(request);
  // A page on another site can send plain text without asking first, but not JSON.
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) {
    return NextResponse.json({ error: "Send a JSON body with text or an image." }, { status: 415, headers: cors });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send a JSON body with text or an image." }, { status: 400, headers: cors });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "That dump could not be read. Text must be under 8,000 characters and images under 6 MB." },
      { status: 400, headers: cors },
    );
  }

  const input = { text: parsed.data.text.trim(), imageDataUrl: parsed.data.imageDataUrl ?? null };
  if (!input.text && !input.imageDataUrl) {
    return NextResponse.json({ error: "Add a note or a photo first." }, { status: 400, headers: cors });
  }

  const serverNow = new Date();
  let now = serverNow;
  let utcOffsetMinutes = serverNow.getTimezoneOffset();
  if (parsed.data.now) {
    const clientNow = new Date(parsed.data.now);
    // Accept a client clock only when it is close to the server clock; this keeps relative dates
    // in the user's timezone without trusting arbitrary timestamps.
    if (!Number.isNaN(clientNow.getTime()) && Math.abs(clientNow.getTime() - serverNow.getTime()) < 36 * 3_600_000) {
      now = clientNow;
      if (typeof parsed.data.utcOffsetMinutes === "number") utcOffsetMinutes = parsed.data.utcOffsetMinutes;
    }
  }
  const config = getAiConfig();
  const imageOnly = Boolean(input.imageDataUrl) && !input.text;

  if (config) {
    const limit = takeRateLimit(clientKey(request));
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many AI parses in a row. Wait a minute and try again." },
        { status: 429, headers: { ...cors, "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
  }

  if (!config) {
    const notice = imageOnly
      ? "No AI key is configured on the server, so Daystack used a sample receipt result. Add AI_API_KEY to read the actual photo."
      : "No AI key is configured on the server, so Daystack used its built-in parser.";
    return NextResponse.json(mockOutcome(input, now, notice), { headers: cors });
  }

  try {
    const items = await parseWithAi(config, { ...input, now, utcOffsetMinutes });
    return NextResponse.json({ engine: "ai", items } satisfies ParseOutcome, { headers: cors });
  } catch (error) {
    console.error("[daystack] AI parser failed, falling back to the built-in parser.", error);
    const notice = imageOnly
      ? "The AI parser was not available, so Daystack used a sample receipt result. Edit it to match your photo."
      : "The AI parser was not available, so Daystack used its built-in parser.";
    return NextResponse.json(mockOutcome(input, now, notice), { headers: cors });
  }
}
