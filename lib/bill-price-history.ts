import { parseIso } from "./dates";
import type { Item } from "./types";
import { amountOf, isVaultItem } from "./vault";

export const BILL_PRICE_ROWS = 6;

export interface BillPrice {
  /** ISO date the bill was due, or paid when it had no due date. */
  date: string;
  amount: number;
}

export interface BillPriceHistory {
  /** Paid amounts, newest first. */
  paid: BillPrice[];
  /** This bill against the last paid one; null without an amount on this bill. */
  change: { from: number; difference: number; percent: number } | null;
}

function billKey(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Paid bills by name, read from the closed cards. Nothing extra is saved. */
export function groupPaidBills(items: readonly Item[]): Map<string, BillPrice[]> {
  const groups = new Map<string, BillPrice[]>();
  for (const item of items) {
    if (!isVaultItem(item) || item.status !== "done" || amountOf(item) <= 0) continue;
    const date = parseIso(item.dueAt) ?? parseIso(item.completedAt);
    if (!date) continue;
    const key = billKey(item.title);
    groups.set(key, [...(groups.get(key) ?? []), { date: date.toISOString(), amount: amountOf(item) }]);
  }
  for (const prices of groups.values()) prices.sort((a, b) => b.date.localeCompare(a.date));
  return groups;
}

/** Null when this bill was never paid before with an amount. */
export function billPriceHistory(bill: Item, paidBills: ReadonlyMap<string, BillPrice[]>): BillPriceHistory | null {
  const paid = paidBills.get(billKey(bill.title));
  if (!paid?.length) return null;
  const from = paid[0]!.amount;
  const difference = Math.round((amountOf(bill) - from) * 100) / 100;
  return {
    paid: paid.slice(0, BILL_PRICE_ROWS),
    change: amountOf(bill) > 0 ? { from, difference, percent: Math.round((difference / from) * 100) } : null,
  };
}
