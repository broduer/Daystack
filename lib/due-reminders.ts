import { combineDateAndTime, formatDueTime, parseIso } from "./dates";
import type { FocusNotificationPermission } from "./focus";
import type { Item } from "./types";

export const DUE_REMINDER_KEYS_STORAGE_KEY = "daystack:due-reminders:v1";
export const DUE_REMINDER_GRACE_MS = 60 * 60_000;
export const DUE_REMINDER_KEY_LIMIT = 200;
export const DUE_REMINDER_EVENT = "daystack:open-card";

export interface DueReminder {
  /** Stable card id plus the exact due timestamp. */
  key: string;
  itemId: string;
  itemTitle: string;
  /** Local wall-clock due time in milliseconds. */
  scheduledAt: number;
  /** Friendly local time such as "5:00 PM". */
  timeLabel: string;
  /** Notification title with the due time and the card title. */
  title: string;
  body: string;
  tag: string;
  /** Same-origin deep link that opens this card. */
  url: string;
}

export interface DueReminderInput {
  items: Item[];
  now: Date;
  sentKeys: string[];
  notify: boolean;
  permission: FocusNotificationPermission;
  graceMs?: number;
}

/** Local due timestamp for an active card with both a due date and a due time. */
export function dueReminderTime(item: Item): number | null {
  if (item.status !== "open") return null;
  if (!item.dueAt || !item.dueTime) return null;
  const dueDate = parseIso(item.dueAt);
  if (!dueDate) return null;
  const combined = combineDateAndTime(dueDate, item.dueTime);
  return combined ? combined.getTime() : null;
}

/** The URL a due reminder tap opens for one card. */
export function dueReminderUrl(itemId: string): string {
  return `/?card=${encodeURIComponent(itemId)}`;
}

/** Reads the card id from a query string such as "?card=electric-bill" or a full URL. */
export function dueReminderCardIdFromLocation(searchOrUrl: string): string | null {
  if (!searchOrUrl) return null;
  try {
    const search = searchOrUrl.includes("?") ? new URL(searchOrUrl, "https://daystack.local").search : searchOrUrl;
    const value = new URLSearchParams(search).get("card");
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

/** Builds the system notification copy and click data for one timed card. */
export function buildDueReminder(item: Item): DueReminder | null {
  const scheduledAt = dueReminderTime(item);
  if (scheduledAt === null) return null;
  const timeLabel = formatDueTime(item.dueTime) ?? item.dueTime ?? "";
  if (!timeLabel) return null;
  const title = `${timeLabel} · ${item.title}`;
  return {
    key: `${item.id}:${scheduledAt}`,
    itemId: item.id,
    itemTitle: item.title,
    scheduledAt,
    timeLabel,
    title,
    body: "Due now. Tap to open this card.",
    tag: `daystack-due-${item.id}-${scheduledAt}`,
    url: dueReminderUrl(item.id),
  };
}

/**
 * Picks the timed cards that should alert now. It respects the saved alert
 * toggle and browser permission, waits for the exact local due time, skips
 * old dues beyond the grace window, and never repeats a card at the same time.
 */
export function collectDueReminders({
  items,
  now,
  sentKeys,
  notify,
  permission,
  graceMs = DUE_REMINDER_GRACE_MS,
}: DueReminderInput): DueReminder[] {
  if (!notify || permission !== "granted") return [];
  const nowMs = now.getTime();
  const sent = new Set(sentKeys);
  const picked: DueReminder[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const reminder = buildDueReminder(item);
    if (!reminder) continue;
    if (reminder.scheduledAt > nowMs) continue;
    if (nowMs - reminder.scheduledAt > graceMs) continue;
    if (sent.has(reminder.key) || seen.has(reminder.key)) continue;
    seen.add(reminder.key);
    picked.push(reminder);
  }
  return picked;
}

/** Adds recently sent keys, dedupes them, and keeps the newest 200. */
export function appendDueReminderKeys(current: string[], keys: string[]): string[] {
  if (keys.length === 0) return current;
  const merged = [...current, ...keys].filter((key, index, all) => all.indexOf(key) === index);
  return merged.slice(-DUE_REMINDER_KEY_LIMIT);
}

export function parseDueReminderKeys(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return [];
    const data = parsed as { version?: unknown; keys?: unknown };
    if (data.version !== 1 || !Array.isArray(data.keys)) return [];
    const keys = data.keys.filter((key): key is string => typeof key === "string" && key.length > 0 && key.length <= 220);
    return keys.filter((key, index) => keys.indexOf(key) === index).slice(-DUE_REMINDER_KEY_LIMIT);
  } catch {
    return [];
  }
}

export function serializeDueReminderKeys(keys: string[]): string {
  return JSON.stringify({ version: 1, keys: keys.slice(-DUE_REMINDER_KEY_LIMIT) });
}

/** Focus notification data type shared by the runner and service worker. */
export const DUE_REMINDER_NOTIFICATION_TYPE = "daystack-due-reminder";
