import {
  AI_RESPONSE_JSON_SCHEMA,
  itemDraftSchema,
  normalizeDrafts,
} from "./parser";
import type { ItemDraft } from "./types";
import { z } from "zod";

const CHAT_COMPLETIONS_TIMEOUT_MS = 25_000;
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-4o-mini";

export interface AiParseInput {
  text: string;
  imageDataUrl: string | null;
  now: Date;
  /** Minutes behind UTC, matching Date#getTimezoneOffset(), for the user's local calendar. */
  utcOffsetMinutes?: number;
}

export interface AiConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export function getAiConfig(): AiConfig | null {
  const apiKey = (process.env.AI_API_KEY || process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (process.env.AI_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ""),
    model: (process.env.AI_MODEL || DEFAULT_MODEL).trim(),
  };
}

function localContext(now: Date, offsetMinutes: number) {
  // Shift the instant by the user's offset, then format in UTC to read the user's wall clock.
  const shifted = new Date(now.getTime() - offsetMinutes * 60_000);
  const dateLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(shifted);
  const timeLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
  }).format(shifted);
  const sign = offsetMinutes <= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return {
    dateLabel,
    timeLabel,
    offsetLabel: `UTC${sign}${hh}:${mm}`,
    offsetIso: `${sign}${hh}:${mm}`,
  };
}

function systemPrompt(now: Date, utcOffsetMinutes: number): string {
  const context = localContext(now, utcOffsetMinutes);
  return [
    "You are Daystack's parser. Turn messy everyday life admin into strict JSON.",
    `The user's local date and time is ${context.dateLabel} at ${context.timeLabel} (${context.offsetLabel}).`,
    "Return only a JSON object with an \"items\" array. Do not add commentary.",
    "Rules:",
    "- Split a receipt or a multi-part note into one item per thing to track. Never invent items that are not in the text or image.",
    "- title: a short noun phrase without price or date, 2-8 words. Keep the user's language.",
    "- category: one of Food, Home, Money, Errand, People, Other.",
    "- nextAction: one concrete imperative step, starting with a verb.",
    `- dueAt: ISO 8601 for deadlines, bills, renewals, and appointments, written in the user's timezone with offset ${context.offsetIso} (for example 2026-12-24T23:59:59${context.offsetIso}). Use 23:59:59 local time when no time is given. Otherwise null.`,
    "- dueTime: 24-hour local time as HH:mm when the text states a clock time (for example 17:00 for \"at 5pm\"), else null.",
    `- expiresAt: ISO 8601 end of day for food or perishables that expire, in the user's timezone with offset ${context.offsetIso}, or null. Only foods and expiring things get expiresAt.`,
    "- Resolve relative dates from the current local date: today, tomorrow, Friday, next Tuesday (the weekday in the next Monday-based week), in 3 days, and month-day names.",
    "- amount: number in USD when a price or bill amount is stated, else null. For a receipt line, use that line's price.",
    "- effortMins: realistic integer minutes from 2 to 240. Quick messages are 5, paying a bill is 3-5, an errand is 15-25.",
    "- locationHint: short place name such as Home Depot, CVS, Online, Fridge, or null.",
    "- repeatCycle: none, daily, weekly, biweekly, monthly, quarterly, biannual, or yearly. Monthly bills, yearly car registrations, quarterly furnace filters, weekly plant watering. Use none unless clearly recurring.",
    "- quantity: number (default 1); unit: short unit like L, pack, eggs, bag, or null.",
    "- For Food: lowStockThreshold is usually 1. estimatedValue is the price or estimated value, else null.",
    "- confidence: number from 0 to 1.",
    "- If a photo is unreadable or nothing actionable is present, return {\"items\": []}.",
    "- Use null for every property that does not apply. Every property in the schema is required.",
  ].join("\n");
}

function userContent(input: AiParseInput): Array<Record<string, unknown>> {
  const content: Array<Record<string, unknown>> = [];
  if (input.text) {
    content.push({
      type: "text",
      text: input.imageDataUrl
        ? `Text from the user: ${input.text}\nAlso parse the attached photo.`
        : `Parse this note: ${input.text}`,
    });
  } else if (input.imageDataUrl) {
    content.push({ type: "text", text: "Parse this photo into Daystack items." });
  }
  if (input.imageDataUrl) {
    content.push({ type: "image_url", image_url: { url: input.imageDataUrl } });
  }
  return content;
}

const aiItemsSchema = z.object({ items: z.array(z.unknown()).max(20) });

function extractJson(content: string): unknown {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const body = fenced ? fenced[1] : trimmed;
  return JSON.parse(body);
}

function extractContent(payload: unknown): string {
  if (!payload || typeof payload !== "object") throw new Error("Empty AI response.");
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) throw new Error("The AI response had no choices.");
  const message = (choices[0] as { message?: { content?: unknown } }).message;
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : ""))
      .join("\n");
  }
  throw new Error("The AI response content was empty.");
}

async function callChatCompletions(
  config: AiConfig,
  input: AiParseInput,
  strictSchema: boolean,
): Promise<unknown> {
  const body: Record<string, unknown> = {
    model: config.model,
    temperature: 0.1,
    messages: [
      { role: "system", content: systemPrompt(input.now, input.utcOffsetMinutes ?? input.now.getTimezoneOffset()) },
      { role: "user", content: userContent(input) },
    ],
    response_format: strictSchema
      ? {
          type: "json_schema",
          json_schema: {
            name: "daystack_parse",
            strict: true,
            schema: AI_RESPONSE_JSON_SCHEMA,
          },
        }
      : { type: "json_object" },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHAT_COMPLETIONS_TIMEOUT_MS);
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      const error = new Error(`AI request failed with status ${response.status}: ${errorText.slice(0, 300)}`);
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    const payload: unknown = await response.json();
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

/** Calls an OpenAI-compatible chat completions API and validates the structured output. */
export async function parseWithAi(config: AiConfig, input: AiParseInput): Promise<ItemDraft[]> {
  let payload: unknown;
  try {
    payload = await callChatCompletions(config, input, true);
  } catch (error) {
    const status = (error as Error & { status?: number }).status;
    // Some OpenAI-compatible providers do not support json_schema. Retry once with json_object.
    if (status === 400 || status === 422) {
      payload = await callChatCompletions(config, input, false);
    } else {
      throw error;
    }
  }

  const content = extractContent(payload);
  let json: unknown;
  try {
    json = extractJson(content);
  } catch {
    // Some providers wrap JSON in prose even when asked not to. Try the outermost object.
    const start = content.indexOf("{");
    const end = content.lastIndexOf("}");
    if (start === -1 || end <= start) throw new Error("The AI response was not valid JSON.");
    json = JSON.parse(content.slice(start, end + 1));
  }

  const envelope = aiItemsSchema.safeParse(json);
  if (!envelope.success) throw new Error("The AI response did not match the expected shape.");

  const drafts: ItemDraft[] = [];
  for (const raw of envelope.data.items) {
    const normalized = normalizeDrafts([raw]);
    for (const item of normalized) {
      const check = itemDraftSchema.safeParse(item);
      if (check.success) drafts.push(item);
    }
  }
  return drafts.slice(0, 12);
}
