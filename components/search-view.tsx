"use client";

import * as React from "react";
import Link from "next/link";
import {
  CalendarDays,
  CheckCircle2,
  Clock3,
  MapPin,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldLabel, Input, Select } from "@/components/ui/input";
import { CategoryIcon } from "@/components/category-icon";
import { useApp } from "@/components/app-provider";
import { useNow } from "@/components/hooks";
import {
  defaultSearchFilters,
  searchItems,
  searchPrimaryDate,
  searchStatusCounts,
  searchStatusOf,
  type SearchCardStatus,
  type SearchFilters,
  type SearchStatusFilter,
} from "@/lib/search";
import { dueLabel, expiryLabel, formatMoney, formatShortDate, parseIso } from "@/lib/dates";
import { CATEGORIES, type Category, type Item } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS_OPTIONS: Array<{ value: SearchStatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "done", label: "Done" },
  { value: "snoozed", label: "Snoozed" },
];

const STATUS_BADGE: Record<SearchCardStatus, { label: string; tone: "accent" | "mint" | "neutral" }> = {
  active: { label: "Active", tone: "accent" },
  done: { label: "Done", tone: "mint" },
  snoozed: { label: "Snoozed", tone: "neutral" },
};

function parseAmount(value: string): number | null {
  if (value.trim() === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function SearchView() {
  const { items, hydrated } = useApp();
  const now = useNow();
  const [query, setQuery] = React.useState("");
  const [status, setStatus] = React.useState<SearchStatusFilter>("all");
  const [category, setCategory] = React.useState<Category | "all">("all");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [minAmount, setMinAmount] = React.useState("");
  const [maxAmount, setMaxAmount] = React.useState("");

  const counts = React.useMemo(() => searchStatusCounts(items, now), [items, now]);
  const filters = React.useMemo<SearchFilters>(
    () => ({
      query,
      status,
      category,
      fromDate: fromDate || null,
      toDate: toDate || null,
      minAmount: parseAmount(minAmount),
      maxAmount: parseAmount(maxAmount),
    }),
    [query, status, category, fromDate, toDate, minAmount, maxAmount],
  );
  const results = React.useMemo(() => searchItems(items, filters, now), [items, filters, now]);
  const filtersActive = Boolean(
    query.trim() || status !== "all" || category !== "all" || fromDate || toDate || minAmount || maxAmount,
  );

  const clearFilters = () => {
    const defaults = defaultSearchFilters();
    setQuery(defaults.query);
    setStatus(defaults.status);
    setCategory(defaults.category);
    setFromDate("");
    setToDate("");
    setMinAmount("");
    setMaxAmount("");
  };

  if (!hydrated) return null;

  return (
    <div className="animate-fade">
      <PageHeader
        eyebrow="Search"
        title={
          <>
            Every card, one search box<span className="text-accent">.</span>
          </>
        }
        description="Look across active, done, and snoozed cards. Filter by category, date range, or amount to find the history you need."
      />

      <section
        aria-label="Search filters"
        className="mt-7 rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-5"
      >
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
            strokeWidth={2}
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search title, next step, place, amount…"
            aria-label="Search cards"
            autoComplete="off"
            className="h-12 rounded-2xl pl-11 text-[15px]"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Card status" className="flex flex-wrap gap-1.5">
            {STATUS_OPTIONS.map((option) => {
              const selected = status === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setStatus(option.value)}
                  className={cn(
                    "inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition",
                    selected
                      ? "border-accent/50 bg-accent text-accent-ink"
                      : "border-line bg-canvas/45 text-muted hover:border-line-strong hover:text-ink",
                  )}
                >
                  {option.label}
                  <span
                    className={cn(
                      "text-[10.5px] font-bold tabular-nums",
                      selected ? "text-accent-ink/70" : "text-faint",
                    )}
                  >
                    {counts[option.value]}
                  </span>
                </button>
              );
            })}
          </div>
          {filtersActive ? (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="h-9 px-3 text-xs">
              <X className="h-3.5 w-3.5" strokeWidth={2} />
              Clear filters
            </Button>
          ) : null}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          <div className="col-span-2 min-w-0 sm:col-span-1">
            <FieldLabel htmlFor="search-category">Category</FieldLabel>
            <Select
              id="search-category"
              value={category}
              onChange={(event) => setCategory(event.target.value as Category | "all")}
              className="h-11 rounded-2xl py-0 text-sm"
            >
              <option value="all">All categories</option>
              {CATEGORIES.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </Select>
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="search-from">From date</FieldLabel>
            <Input
              id="search-from"
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
              className="h-11 rounded-2xl py-0 text-sm"
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="search-to">To date</FieldLabel>
            <Input
              id="search-to"
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
              className="h-11 rounded-2xl py-0 text-sm"
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="search-min">Min amount ($)</FieldLabel>
            <Input
              id="search-min"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={minAmount}
              onChange={(event) => setMinAmount(event.target.value)}
              placeholder="0"
              className="h-11 rounded-2xl py-0 text-sm"
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="search-max">Max amount ($)</FieldLabel>
            <Input
              id="search-max"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={maxAmount}
              onChange={(event) => setMaxAmount(event.target.value)}
              placeholder="Any"
              className="h-11 rounded-2xl py-0 text-sm"
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="search-results-title" className="mt-8">
        <div className="mb-3.5">
          <h2
            id="search-results-title"
            className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.025em] text-ink"
          >
            Results
          </h2>
          <p className="mt-2 text-xs text-faint sm:text-[13px]" aria-live="polite">
            {results.length} {results.length === 1 ? "card" : "cards"} matched. Most recent first.
          </p>
        </div>

        {items.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line-strong bg-surface/40 px-5 py-10 text-center">
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-accent/10 text-accent">
              <Search className="h-5 w-5" strokeWidth={1.9} />
            </span>
            <p className="mt-3 text-sm font-semibold text-ink">Nothing to search yet.</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
              Dump something or load demo mode, then come back to find any card here, open or closed.
            </p>
            <Link
              href="/dump"
              className="mt-4 inline-flex h-10 items-center justify-center gap-2 rounded-full bg-accent px-4 text-xs font-semibold text-accent-ink shadow-[0_16px_40px_-18px_rgba(201,242,107,0.6)] transition hover:bg-accent-strong active:scale-[0.97]"
            >
              Dump something
            </Link>
          </div>
        ) : results.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line-strong bg-surface/40 px-5 py-10 text-center">
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-white/[0.04] text-faint">
              <SlidersHorizontal className="h-5 w-5" strokeWidth={1.9} />
            </span>
            <p className="mt-3 text-sm font-semibold text-ink">No cards match these filters.</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
              Try a shorter search, widen the date range, or clear the filters to see every card again.
            </p>
            <Button variant="secondary" size="sm" onClick={clearFilters} className="mt-4 h-10 px-4">
              <X className="h-3.5 w-3.5" strokeWidth={2} />
              Clear filters
            </Button>
          </div>
        ) : (
          <ul className="space-y-3">
            {results.map((item) => (
              <SearchResultCard key={item.id} item={item} now={now} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function SearchResultCard({ item, now }: { item: Item; now: Date }) {
  const status = searchStatusOf(item, now);
  const badge = STATUS_BADGE[status];
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const completed = parseIso(item.completedAt);
  const snoozedUntil = parseIso(item.snoozedUntil);
  const primary = searchPrimaryDate(item);

  let dateText: string | null = null;
  if (status === "done") {
    dateText = completed ? `Done ${formatShortDate(completed)}` : primary ? formatShortDate(primary) : null;
  } else if (status === "snoozed") {
    dateText = snoozedUntil ? `Wakes ${formatShortDate(snoozedUntil)}` : null;
  } else if (due) {
    dateText = dueLabel(due, now);
  } else if (expires) {
    dateText = expiryLabel(expires, now);
  } else if (primary) {
    dateText = `Added ${formatShortDate(primary)}`;
  }
  const dateIsLate =
    status === "active" && Boolean(dateText && (dateText.startsWith("Overdue") || dateText.startsWith("Expired")));

  return (
    <li>
      <article className="rounded-3xl border border-line bg-surface/85 p-4 shadow-card transition hover:border-line-strong sm:p-5">
        <div className="flex items-start gap-3 sm:gap-4">
          <CategoryIcon category={item.category} className="mt-0.5 h-10 w-10 sm:h-11 sm:w-11" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.17em] text-faint">{item.category}</span>
              <Badge tone={badge.tone} size="sm">
                {badge.label}
              </Badge>
            </div>
            <h3 className="mt-2 break-words text-[1.04rem] font-bold leading-snug tracking-[-0.012em] text-ink sm:text-[1.12rem]">
              {item.title}
            </h3>
            <p className="mt-1.5 break-words text-[13.5px] leading-relaxed text-muted sm:text-sm">
              {item.nextAction}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-xs text-muted">
              {dateText ? (
                <span className={cn("inline-flex items-center gap-1.5", dateIsLate && "text-danger")}>
                  {status === "done" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
                  ) : status === "snoozed" ? (
                    <Clock3 className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
                  ) : (
                    <CalendarDays className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
                  )}
                  {dateText}
                </span>
              ) : null}
              {item.amount !== null && item.amount > 0 ? (
                <span className="font-semibold tabular-nums text-ink/90">{formatMoney(item.amount)}</span>
              ) : null}
              {item.locationHint ? (
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-faint" strokeWidth={1.9} />
                  <span className="break-words">{item.locationHint}</span>
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </article>
    </li>
  );
}
