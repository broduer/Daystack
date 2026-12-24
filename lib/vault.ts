import type { Item } from "./types";
import { isItemActive, isOverdue } from "./stack";
import { isSameMonth, parseIso } from "./dates";

export interface VaultSummary {
  items: Item[];
  recent: Item[];
  dueThisMonth: number;
  overdueCount: number;
  overdueTotal: number;
  upcomingTotal: number;
  nextItem: Item | null;
}

export function isVaultItem(item: Item): boolean {
  return item.category === "Money";
}

const RENEWAL_RE = /registration|renewal|renew|license|passport|inspection|membership/i;

/** True when a title or next action describes a renewal rather than a bill. */
export function isRenewalText(text: string): boolean {
  return RENEWAL_RE.test(text);
}

export function amountOf(item: Item): number {
  return item.amount && Number.isFinite(item.amount) ? item.amount : 0;
}

/** Bills and renewals, plus the totals shown on the Vault screen. */
export function buildVault(items: Item[], now: Date): VaultSummary {
  const money = items.filter(isVaultItem);
  const open = money
    .filter((item) => isItemActive(item, now))
    .sort((a, b) => {
      const aTime = parseIso(a.dueAt)?.getTime() ?? Number.POSITIVE_INFINITY;
      const bTime = parseIso(b.dueAt)?.getTime() ?? Number.POSITIVE_INFINITY;
      if (aTime !== bTime) return aTime - bTime;
      return a.title.localeCompare(b.title);
    });

  let dueThisMonth = 0;
  let overdueCount = 0;
  let overdueTotal = 0;
  for (const item of open) {
    const due = parseIso(item.dueAt);
    if (!due) continue;
    if (isSameMonth(due, now)) dueThisMonth += amountOf(item);
    if (isOverdue(item, now)) {
      overdueCount += 1;
      overdueTotal += amountOf(item);
    }
  }

  const upcoming = open.filter((item) => {
    const due = parseIso(item.dueAt);
    return Boolean(due && due.getTime() >= now.getTime());
  });

  const recent = money
    .filter((item) => item.status === "done" && item.completedAt)
    .sort((a, b) => new Date(b.completedAt as string).getTime() - new Date(a.completedAt as string).getTime())
    .slice(0, 3);

  return {
    items: open,
    recent,
    dueThisMonth: Math.round(dueThisMonth * 100) / 100,
    overdueCount,
    overdueTotal: Math.round(overdueTotal * 100) / 100,
    upcomingTotal: Math.round(upcoming.reduce((sum, item) => sum + amountOf(item), 0) * 100) / 100,
    nextItem: upcoming[0] ?? null,
  };
}

export function vaultDueTone(item: Item, now: Date): "danger" | "warn" | "neutral" {
  const due = parseIso(item.dueAt);
  if (!due) return "neutral";
  if (isOverdue(item, now)) return "danger";
  const diffHours = (due.getTime() - now.getTime()) / 3_600_000;
  if (diffHours <= 72) return "warn";
  return "neutral";
}
