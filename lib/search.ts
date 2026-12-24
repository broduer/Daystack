import { CATEGORIES, type Category, type Item } from "./types";
import { formatMoney, parseIso, toDateInputValue } from "./dates";
import { isItemActive } from "./stack";

export type SearchStatusFilter = "all" | "active" | "done" | "snoozed";
export type SearchCardStatus = Exclude<SearchStatusFilter, "all">;

export interface SearchFilters {
  query: string;
  status: SearchStatusFilter;
  category: Category | "all";
  fromDate: string | null;
  toDate: string | null;
  minAmount: number | null;
  maxAmount: number | null;
}

export interface SearchStatusCounts {
  all: number;
  active: number;
  done: number;
  snoozed: number;
}

export function defaultSearchFilters(): SearchFilters {
  return {
    query: "",
    status: "all",
    category: "all",
    fromDate: null,
    toDate: null,
    minAmount: null,
    maxAmount: null,
  };
}

/**
 * The date a card is filed under: completion date for done cards, otherwise the
 * due date, then the expiry date, then the creation date.
 */
export function searchPrimaryDate(item: Item): Date | null {
  if (item.status === "done") {
    const completed = parseIso(item.completedAt);
    if (completed) return completed;
  }
  return parseIso(item.dueAt) ?? parseIso(item.expiresAt) ?? parseIso(item.createdAt);
}

/** Active includes open cards and snoozed cards whose wake-up time has passed. */
export function searchStatusOf(item: Item, now: Date): SearchCardStatus {
  if (item.status === "done") return "done";
  if (isItemActive(item, now)) return "active";
  return "snoozed";
}

export function searchStatusCounts(items: Item[], now: Date): SearchStatusCounts {
  const counts: SearchStatusCounts = { all: items.length, active: 0, done: 0, snoozed: 0 };
  for (const item of items) {
    counts[searchStatusOf(item, now)] += 1;
  }
  return counts;
}

function normalizeDateFilter(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function matchesQuery(item: Item, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const amountText =
    item.amount !== null && Number.isFinite(item.amount)
      ? `${item.amount} ${item.amount.toFixed(2)} ${formatMoney(item.amount)}`
      : "";
  const haystack = [item.title, item.nextAction, item.category, item.locationHint ?? "", amountText]
    .join(" ")
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

function matchesDateRange(item: Item, fromDate: string | null, toDate: string | null): boolean {
  if (!fromDate && !toDate) return true;
  const primary = searchPrimaryDate(item);
  if (!primary) return false;
  const day = toDateInputValue(primary);
  if (fromDate && day < fromDate) return false;
  if (toDate && day > toDate) return false;
  return true;
}

function matchesAmount(item: Item, minAmount: number | null, maxAmount: number | null): boolean {
  if (minAmount === null && maxAmount === null) return true;
  if (item.amount === null || !Number.isFinite(item.amount)) return false;
  if (minAmount !== null && item.amount < minAmount) return false;
  if (maxAmount !== null && item.amount > maxAmount) return false;
  return true;
}

function searchSortTime(item: Item): number {
  const stamp =
    item.status === "done"
      ? (parseIso(item.completedAt) ?? parseIso(item.createdAt))
      : parseIso(item.createdAt);
  return stamp?.getTime() ?? 0;
}

/** Text, status, category, date range, and amount filters over every card, closed ones included. */
export function searchItems(items: Item[], filters: SearchFilters, now: Date): Item[] {
  const fromDate = normalizeDateFilter(filters.fromDate);
  const toDate = normalizeDateFilter(filters.toDate);
  const minAmount =
    typeof filters.minAmount === "number" && Number.isFinite(filters.minAmount) ? filters.minAmount : null;
  const maxAmount =
    typeof filters.maxAmount === "number" && Number.isFinite(filters.maxAmount) ? filters.maxAmount : null;

  return items
    .filter((item) => {
      if (filters.status !== "all" && searchStatusOf(item, now) !== filters.status) return false;
      if (filters.category !== "all" && item.category !== filters.category) return false;
      if (!matchesQuery(item, filters.query)) return false;
      if (!matchesDateRange(item, fromDate, toDate)) return false;
      if (!matchesAmount(item, minAmount, maxAmount)) return false;
      return true;
    })
    .sort((a, b) => {
      const timeDiff = searchSortTime(b) - searchSortTime(a);
      if (timeDiff !== 0) return timeDiff;
      const titleDiff = a.title.localeCompare(b.title);
      if (titleDiff !== 0) return titleDiff;
      return a.id.localeCompare(b.id);
    });
}

/** Turns filters into a shareable query string. Default values are left out. */
export function searchFiltersToQuery(filters: SearchFilters): string {
  const params = new URLSearchParams();
  const query = filters.query.trim();
  if (query) params.set("q", query);
  if (filters.status !== "all") params.set("status", filters.status);
  if (filters.category !== "all") params.set("category", filters.category);
  const fromDate = normalizeDateFilter(filters.fromDate);
  if (fromDate) params.set("from", fromDate);
  const toDate = normalizeDateFilter(filters.toDate);
  if (toDate) params.set("to", toDate);
  const minAmount =
    typeof filters.minAmount === "number" && Number.isFinite(filters.minAmount) ? filters.minAmount : null;
  if (minAmount !== null) params.set("min", String(minAmount));
  const maxAmount =
    typeof filters.maxAmount === "number" && Number.isFinite(filters.maxAmount) ? filters.maxAmount : null;
  if (maxAmount !== null) params.set("max", String(maxAmount));
  return params.toString();
}

/** Reads filters from a query string or URLSearchParams. Unknown or invalid values fall back to defaults. */
export function searchFiltersFromQuery(input: string | URLSearchParams): SearchFilters {
  const raw = typeof input === "string" ? input.replace(/^\?/, "") : input.toString();
  const params = new URLSearchParams(raw);
  const defaults = defaultSearchFilters();
  const statusRaw = params.get("status");
  const status: SearchStatusFilter =
    statusRaw === "active" || statusRaw === "done" || statusRaw === "snoozed" ? statusRaw : defaults.status;
  const categoryRaw = params.get("category");
  const category: Category | "all" =
    categoryRaw && (CATEGORIES as readonly string[]).includes(categoryRaw) ? (categoryRaw as Category) : "all";
  const parseBound = (key: string): number | null => {
    const value = params.get(key);
    if (value === null || value.trim() === "") return null;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  };
  return {
    query: params.get("q") ?? "",
    status,
    category,
    fromDate: normalizeDateFilter(params.get("from")),
    toDate: normalizeDateFilter(params.get("to")),
    minAmount: parseBound("min"),
    maxAmount: parseBound("max"),
  };
}

/** True when at least one filter differs from the defaults. */
export function hasActiveSearchFilters(filters: SearchFilters): boolean {
  return searchFiltersToQuery(filters) !== "";
}
