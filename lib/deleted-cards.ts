import { readBrowserStorageValue } from "./browser-storage";
import { writeLocalStorageValue } from "./storage-write";

export const DELETED_CARDS_STORAGE_KEY = "daystack:deleted-cards:v1";
/** About 30 KB when full. The oldest marks go first. */
export const DELETED_CARDS_LIMIT = 2000;

const MARK = /^[a-z0-9]{1,11}$/;

/** A short mark for a card id. Nothing about the card can be read back from it. */
export function deletedCardMark(id: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < id.length; index += 1) {
    const code = id.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Newest first, each card once. */
export function normalizeDeletedCards(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const marks = value.filter((mark): mark is string => typeof mark === "string" && MARK.test(mark));
  return [...new Set(marks)].slice(0, DELETED_CARDS_LIMIT);
}

export function parseDeletedCards(raw: string | null): string[] {
  if (!raw) return [];
  try {
    return normalizeDeletedCards((JSON.parse(raw) as { cards?: unknown } | null)?.cards);
  } catch {
    return [];
  }
}

export function serializeDeletedCards(marks: readonly string[]): string {
  return JSON.stringify({ version: 1, cards: normalizeDeletedCards(marks) });
}

type WithId = { id: string };

/** Cards that went away are marked. Cards that came back, for example by Undo, lose their mark. */
export function updateDeletedCards(marks: string[], before: readonly WithId[], after: readonly WithId[]): string[] {
  const had = new Set(before.map((item) => item.id));
  const has = new Set(after.map((item) => item.id));
  const gone = [...had].filter((id) => !has.has(id)).map(deletedCardMark);
  const back = new Set([...has].filter((id) => !had.has(id)).map(deletedCardMark));
  if (gone.length === 0 && !marks.some((mark) => back.has(mark))) return marks;
  return normalizeDeletedCards([...gone, ...marks.filter((mark) => !back.has(mark))]);
}

export function readDeletedCards(): string[] {
  return parseDeletedCards(readBrowserStorageValue(DELETED_CARDS_STORAGE_KEY));
}

export function saveDeletedCards(marks: readonly string[]): void {
  writeLocalStorageValue(DELETED_CARDS_STORAGE_KEY, serializeDeletedCards(marks), { warnLabel: "[daystack] Could not remember a deleted card." });
}

/** Remembers the difference between two card lists. Reads storage first, so open tabs add to one list. */
export function rememberDeletedCards(before: readonly WithId[], after: readonly WithId[]): void {
  if (before === after) return;
  const marks = readDeletedCards();
  const next = updateDeletedCards(marks, before, after);
  if (next !== marks) saveDeletedCards(next);
}

/** The marks inside a backup file, so clearing the browser does not forget them. */
export function deletedCardsFromBackup(text: string): string[] {
  try {
    return normalizeDeletedCards((JSON.parse(text) as { deletedCards?: unknown } | null)?.deletedCards);
  } catch {
    return [];
  }
}
