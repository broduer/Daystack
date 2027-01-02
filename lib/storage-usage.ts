import { STORAGE_KEY } from "./storage";

/**
 * Browsers do not report the local storage limit. Most stop near five million
 * characters for one site, so this is an estimate.
 */
export const LOCAL_STORAGE_ESTIMATE = 5 * 1024 * 1024;
export const STORAGE_LOW_RATIO = 0.8;
export const STORAGE_CRITICAL_RATIO = 0.95;

export type StorageGroupId = "cards" | "undo" | "originals" | "lists" | "other";
export type StorageLevel = "ok" | "low" | "critical" | "full";

export const STORAGE_GROUP_LABELS: Record<StorageGroupId, string> = {
  cards: "Cards",
  undo: "Undo copies",
  originals: "Kept damaged originals",
  lists: "History, lists, and settings",
  other: "Other",
};

export interface StorageUsage {
  used: number;
  /** Share of the estimated limit, from 0 to 1. */
  ratio: number;
  level: StorageLevel;
  /** Groups that use space, largest first. */
  groups: { id: StorageGroupId; size: number }[];
}

function groupForKey(key: string): StorageGroupId {
  if (key === STORAGE_KEY) return "cards";
  if (!key.startsWith("daystack:")) return "other";
  if (key.startsWith("daystack:damaged-")) return "originals";
  if (/(?:^daystack:undo-all-|-undo:v\d+$|shopping-trip-summary)/.test(key)) return "undo";
  return "lists";
}

/** `saveFailed` is the one certain sign that storage is full, whatever the estimate says. */
export function storageLevel(ratio: number, saveFailed: boolean): StorageLevel {
  if (saveFailed) return "full";
  if (ratio >= STORAGE_CRITICAL_RATIO) return "critical";
  return ratio >= STORAGE_LOW_RATIO ? "low" : "ok";
}

export function measureStorage(storage: Pick<Storage, "length" | "key" | "getItem">, saveFailed = false): StorageUsage {
  const sizes = new Map<StorageGroupId, number>();
  let used = 0;
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key === null) continue;
    const size = key.length + (storage.getItem(key)?.length ?? 0);
    used += size;
    const group = groupForKey(key);
    sizes.set(group, (sizes.get(group) ?? 0) + size);
  }
  const ratio = Math.min(1, used / LOCAL_STORAGE_ESTIMATE);
  return {
    used,
    ratio,
    level: storageLevel(ratio, saveFailed),
    groups: [...sizes].map(([id, size]) => ({ id, size })).sort((left, right) => right.size - left.size),
  };
}

export function formatStorageSize(size: number): string {
  if (size < 1024) return size === 0 ? "0 KB" : "Under 1 KB";
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  const megabytes = size / (1024 * 1024);
  return megabytes >= 1024 ? `${Math.round(megabytes / 1024)} GB` : `${megabytes.toFixed(megabytes < 10 ? 1 : 0)} MB`;
}

export function storagePercent(ratio: number): string {
  const percent = Math.round(ratio * 100);
  return percent < 1 ? "under 1%" : `${percent}%`;
}

export const STORAGE_LEVEL_TITLES: Record<StorageLevel, string> = {
  ok: "Plenty of space",
  low: "Space is getting low",
  critical: "Space is almost gone",
  full: "Storage is full",
};

/** What to do about the largest group that can be made smaller. */
export function storageAdvice({ level, groups }: StorageUsage): string {
  if (level === "ok") return "Nothing to do.";
  const first = level === "full" ? "The last change could not be saved. Export a backup first." : "Export a backup first.";
  const tips: Partial<Record<StorageGroupId, string>> = {
    cards: "Then delete old or finished cards you no longer need.",
    undo: "Undo copies leave by themselves after 24 hours.",
    originals: "Then download and delete the damaged originals on this screen.",
    lists: "Then clear focus, item, or reminder history you no longer need.",
  };
  const tip = groups.map((group) => tips[group.id]).find(Boolean);
  return tip ? `${first} ${tip}` : first;
}
