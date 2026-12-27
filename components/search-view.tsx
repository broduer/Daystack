"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Bookmark,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  MapPin,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldLabel, Input, Select } from "@/components/ui/input";
import { CategoryIcon } from "@/components/category-icon";
import { CalendarExportButton } from "@/components/calendar-export-button";
import { CardEditButton } from "@/components/card-edit-button";
import { RepeatQuickMenu, RepeatSummaryLine } from "@/components/repeat-quick-menu";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { useApp } from "@/components/app-provider";
import { useNow } from "@/components/hooks";
import { writeLocalStorageValue } from "@/lib/storage-write";
import {
  defaultSearchFilters,
  hasActiveSearchFilters,
  searchFiltersFromQuery,
  searchFiltersToQuery,
  searchItems,
  searchPrimaryDate,
  searchStatusCounts,
  searchStatusOf,
  type SearchCardStatus,
  type SearchFilters,
  type SearchStatusFilter,
} from "@/lib/search";
import {
  SAVED_SEARCHES_STORAGE_KEY,
  deleteSavedSearch,
  makeSavedSearch,
  parseSavedSearches,
  savedSearchesFromStorageEvent,
  savedSearchFilters,
  serializeSavedSearches,
  upsertSavedSearch,
  type SavedSearch,
} from "@/lib/saved-searches";
import { planBulkAction } from "@/lib/bulk";
import { dueLabel, expiryLabel, formatDueTime, formatMoney, formatShortDate, parseIso } from "@/lib/dates";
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
  const {
    items,
    hydrated,
    bulkCloseItems,
    bulkSnoozeItems,
    bulkDeleteItems,
  } = useApp();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const now = useNow();
  const initialFilters = React.useMemo(() => searchFiltersFromQuery(searchParams.toString()), []);
  const [query, setQuery] = React.useState(initialFilters.query);
  const [status, setStatus] = React.useState<SearchStatusFilter>(initialFilters.status);
  const [category, setCategory] = React.useState<Category | "all">(initialFilters.category);
  const [fromDate, setFromDate] = React.useState(initialFilters.fromDate ?? "");
  const [toDate, setToDate] = React.useState(initialFilters.toDate ?? "");
  const [minAmount, setMinAmount] = React.useState(
    initialFilters.minAmount !== null ? String(initialFilters.minAmount) : "",
  );
  const [maxAmount, setMaxAmount] = React.useState(
    initialFilters.maxAmount !== null ? String(initialFilters.maxAmount) : "",
  );
  const [savedSearches, setSavedSearches] = React.useState<SavedSearch[]>([]);
  const [saveName, setSaveName] = React.useState("");
  const [selecting, setSelecting] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [deleteOpen, setDeleteOpen] = React.useState(false);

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
  const queryString = searchFiltersToQuery(filters);
  const results = React.useMemo(() => searchItems(items, filters, now), [items, filters, now]);
  const filtersActive = hasActiveSearchFilters(filters);
  // Bulk actions only touch picked cards that are visible in the current results,
  // so a filter change never lets Close or Export touch a hidden card.
  const selectedResults = React.useMemo(
    () => results.filter((item) => selectedIds.has(item.id)),
    [results, selectedIds],
  );
  const selectedCount = selectedResults.length;
  const exportSelection = React.useMemo(
    () => planBulkAction("export", selectedResults, selectedResults.map((item) => item.id)).exportItems,
    [selectedResults],
  );

  const applyFilters = (next: SearchFilters) => {
    setQuery(next.query);
    setStatus(next.status);
    setCategory(next.category);
    setFromDate(next.fromDate ?? "");
    setToDate(next.toDate ?? "");
    setMinAmount(next.minAmount !== null ? String(next.minAmount) : "");
    setMaxAmount(next.maxAmount !== null ? String(next.maxAmount) : "");
  };

  const clearFilters = () => applyFilters(defaultSearchFilters());

  // Load saved searches on this device; every user change saves through the shared handler.
  React.useEffect(() => {
    try {
      setSavedSearches(parseSavedSearches(window.localStorage.getItem(SAVED_SEARCHES_STORAGE_KEY)));
    } catch {
      setSavedSearches([]);
    }
  }, []);

  const persistSavedSearches = (next: SavedSearch[]): boolean =>
    writeLocalStorageValue(SAVED_SEARCHES_STORAGE_KEY, serializeSavedSearches(next), {
      warnLabel: "[daystack] Could not save saved searches.",
    });

  // Keep saved searches in sync when another tab saves, deletes, or restores one.
  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      setSavedSearches((current) => savedSearchesFromStorageEvent(event.key, event.newValue, current));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Keep the URL in step with the filters so a search can be shared and reloaded.
  React.useEffect(() => {
    if (!hydrated) return;
    const current = searchParams.toString();
    if (searchFiltersToQuery(searchFiltersFromQuery(current)) === queryString) return;
    router.replace(queryString ? `${pathname}?${queryString}` : pathname, { scroll: false });
  }, [hydrated, queryString, pathname, router, searchParams]);

  // Apply filters when the URL changes from outside, such as back/forward or a shared link.
  React.useEffect(() => {
    const fromUrl = searchFiltersFromQuery(searchParams.toString());
    if (searchFiltersToQuery(fromUrl) === queryString) return;
    applyFilters(fromUrl);
    // Only react to URL changes here; filter edits are handled above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleSaveSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const clean = saveName.replace(/\s+/g, " ").trim();
    if (!clean) return;
    const saved = makeSavedSearch(clean, filters);
    const next = upsertSavedSearch(savedSearches, saved);
    if (!persistSavedSearches(next)) return;
    setSavedSearches(next);
    setSaveName("");
    toast({
      title: "Search saved",
      description: `“${saved.name}” is ready under Saved searches.`,
      tone: "success",
    });
  };

  const handleDeleteSaved = (id: string) => {
    const next = deleteSavedSearch(savedSearches, id);
    if (!persistSavedSearches(next)) return;
    setSavedSearches(next);
  };

  const toggleSelecting = () => {
    setSelecting((value) => !value);
    setSelectedIds(new Set());
    setDeleteOpen(false);
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulk = (action: "close" | "snooze") => {
    const plan = planBulkAction(action, items, selectedResults.map((item) => item.id));
    if (plan.itemIds.length === 0) {
      toast({
        title: "Nothing to update",
        description: "Pick at least one open or snoozed card first.",
        tone: "default",
      });
      return;
    }
    if (action === "close") {
      const { result: payload, keptActions } = runKeptAction("bulkCards", () =>
        bulkCloseItems(plan.itemIds),
      );
      if (!payload) return;
      const count = payload.entries.length;
      setSelectedIds(new Set());
      toast({
        title: `Closed ${count} ${count === 1 ? "card" : "cards"}`,
        description: "They moved to Done and left the active stack.",
        tone: "success",
        ...keptActions,
      });
      return;
    }
    const { result: payload, keptActions } = runKeptAction("bulkCards", () =>
      bulkSnoozeItems(plan.itemIds),
    );
    if (!payload) return;
    const count = payload.entries.length;
    setSelectedIds(new Set());
    toast({
      title: `Snoozed ${count} ${count === 1 ? "card" : "cards"}`,
      description: "They come back tomorrow at 8:00 AM.",
      tone: "default",
      ...keptActions,
    });
  };

  const handleBulkDeleteConfirm = () => {
    const ids = selectedResults.map((item) => item.id);
    setDeleteOpen(false);
    if (ids.length === 0) {
      toast({ title: "Nothing to delete", description: "Pick at least one card first.", tone: "default" });
      return;
    }
    const { result: payload, keptToken, keptActions } = runKeptAction("bulkCards", () =>
      bulkDeleteItems(ids),
    );
    if (!payload) {
      toast({ title: "Nothing to delete", description: "Those cards are already gone.", tone: "default" });
      return;
    }
    const count = payload.entries.length;
    setSelectedIds(new Set());
    toast({
      title: `Deleted ${count} ${count === 1 ? "card" : "cards"}`,
      description: keptToken
        ? "Removed from this device. Undo is kept for 24 hours."
        : "Removed from this device.",
      tone: "default",
      ...keptActions,
    });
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

        <form onSubmit={handleSaveSearch} className="mt-3 flex flex-wrap items-center gap-2">
          <Input
            value={saveName}
            onChange={(event) => setSaveName(event.target.value)}
            placeholder="Name this search"
            aria-label="Saved search name"
            maxLength={40}
            className="h-10 max-w-[220px] flex-1 rounded-2xl text-sm"
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            disabled={!saveName.trim() || !filtersActive}
            className="h-10 px-3.5 text-xs"
          >
            <Bookmark className="h-3.5 w-3.5" strokeWidth={2} />
            Save search
          </Button>
          <span className="text-[11px] text-faint">
            {filtersActive ? "The filters go in the URL too, so a link opens the same search." : "Set a filter first, then save it."}
          </span>
        </form>

        {savedSearches.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2" aria-label="Saved searches">
            <span className="text-[11px] font-bold uppercase tracking-[0.15em] text-faint">Saved</span>
            {savedSearches.map((saved) => {
              const savedFilters = savedSearchFilters(saved);
              const active = searchFiltersToQuery(savedFilters) === queryString;
              return (
                <span
                  key={saved.id}
                  className={cn(
                    "inline-flex items-center overflow-hidden rounded-full border",
                    active
                      ? "border-accent/50 bg-accent/[0.12] text-accent"
                      : "border-line bg-canvas/45 text-muted",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => applyFilters(savedFilters)}
                    className="h-9 max-w-[180px] truncate px-3 text-xs font-semibold transition hover:text-ink"
                    title={`Apply saved search ${saved.name}`}
                  >
                    {saved.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSaved(saved.id)}
                    aria-label={`Delete saved search ${saved.name}`}
                    title="Delete saved search"
                    className="flex h-9 w-8 items-center justify-center text-faint transition hover:bg-danger/10 hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}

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
        <div className="mb-3.5 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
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
          {results.length > 0 ? (
            <Button
              type="button"
              variant={selecting ? "primary" : "secondary"}
              size="sm"
              onClick={toggleSelecting}
              aria-pressed={selecting}
              className="h-10 shrink-0 px-4 text-xs"
            >
              {selecting ? "Done selecting" : "Select cards"}
            </Button>
          ) : null}
        </div>

        {selecting && results.length > 0 ? (
          <div
            role="toolbar"
            aria-label="Bulk actions"
            className="sticky bottom-24 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-3xl border border-accent/30 bg-surface/95 p-3 shadow-card backdrop-blur"
          >
            <span className="px-1 text-xs font-bold text-ink">
              {selectedCount} {selectedCount === 1 ? "card" : "cards"} picked
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={selectedCount === 0}
              onClick={() => handleBulk("close")}
              className="h-10 px-3.5 text-xs"
            >
              Close
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={selectedCount === 0}
              onClick={() => handleBulk("snooze")}
              className="h-10 px-3.5 text-xs"
            >
              Snooze
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={selectedCount === 0}
              onClick={() => setDeleteOpen(true)}
              className="h-10 border-danger/30 px-3.5 text-xs text-danger hover:border-danger/50 hover:bg-danger/10"
            >
              Delete
            </Button>
            <CalendarExportButton
              items={[]}
              scope={{ kind: "cards", items: exportSelection }}
              now={now}
              label={`Export .ics${exportSelection.length > 0 ? ` (${exportSelection.length})` : ""}`}
              ariaLabel="Export picked cards as a calendar file"
              title="Download .ics for picked cards with dates"
              variant="secondary"
              size="sm"
              className="h-10 px-3.5 text-xs"
            />
            <Button variant="ghost" size="sm" onClick={toggleSelecting} className="ml-auto h-10 px-3 text-xs">
              Cancel
            </Button>
          </div>
        ) : null}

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
              <SearchResultCard
                key={item.id}
                item={item}
                now={now}
                selectable={selecting}
                selected={selectedIds.has(item.id)}
                onToggle={() => toggleSelected(item.id)}
              />
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={`Delete ${selectedCount} ${selectedCount === 1 ? "card" : "cards"}?`}
        description="This removes the picked cards from this device. You can undo this for 24 hours."
        confirmLabel={`Delete ${selectedCount === 1 ? "card" : "cards"}`}
        onConfirm={handleBulkDeleteConfirm}
      />
    </div>
  );
}

export function SearchResultCard({
  item,
  now,
  selectable = false,
  selected = false,
  onToggle,
}: {
  item: Item;
  now: Date;
  selectable?: boolean;
  selected?: boolean;
  onToggle?: () => void;
}) {
  const status = searchStatusOf(item, now);
  const badge = STATUS_BADGE[status];
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const completed = parseIso(item.completedAt);
  const snoozedUntil = parseIso(item.snoozedUntil);
  const primary = searchPrimaryDate(item);
  const dueTimeText = due ? formatDueTime(item.dueTime) : null;

  let dateText: string | null = null;
  if (status === "done") {
    dateText = completed ? `Done ${formatShortDate(completed)}` : primary ? formatShortDate(primary) : null;
  } else if (status === "snoozed") {
    dateText = snoozedUntil ? `Wakes ${formatShortDate(snoozedUntil)}` : null;
  } else if (due) {
    dateText = `${dueLabel(due, now)}${dueTimeText ? ` · ${dueTimeText}` : ""}`;
  } else if (expires) {
    dateText = expiryLabel(expires, now);
  } else if (primary) {
    dateText = `Added ${formatShortDate(primary)}`;
  }
  const dateIsLate =
    status === "active" && Boolean(dateText && (dateText.startsWith("Overdue") || dateText.startsWith("Expired")));

  return (
    <li>
      <article
        className={cn(
          "rounded-3xl border bg-surface/85 p-4 shadow-card transition hover:border-line-strong sm:p-5",
          selected ? "border-accent/50 bg-accent/[0.05]" : "border-line",
        )}
      >
        <div className="flex items-start gap-3 sm:gap-4">
          {selectable ? (
            <button
              type="button"
              role="checkbox"
              aria-checked={selected}
              aria-label={`Select ${item.title}`}
              onClick={onToggle}
              className={cn(
                "mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition",
                selected
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-line-strong bg-canvas/60 text-transparent hover:border-accent/50",
              )}
            >
              <Check className="h-4 w-4" strokeWidth={2.6} />
            </button>
          ) : null}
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
            <RepeatSummaryLine item={item} now={now} className="mt-2" />
          </div>
          <div className="flex shrink-0 items-start gap-0.5 sm:gap-1">
            <RepeatQuickMenu item={item} now={now} className="mt-0.5" />
            <CardEditButton item={item} className="mt-0.5" />
          </div>
        </div>
      </article>
    </li>
  );
}
