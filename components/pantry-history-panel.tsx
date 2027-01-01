"use client";

import * as React from "react";
import { ItemHistoryList } from "@/components/item-history-list";
import { Button } from "@/components/ui/button";
import {
  filterItemHistory,
  itemHistoryKindCounts,
  itemHistoryNameOptions,
  ITEM_HISTORY_KIND_FILTERS,
  type ItemHistoryEntry,
  type ItemHistoryKindFilter,
} from "@/lib/item-history";
import { cn } from "@/lib/utils";

/** All Pantry item history, collapsed under one summary line, with item and type filters. */
export function PantryHistoryPanel({
  entries,
  onRestore,
  canRestore,
}: {
  entries: ItemHistoryEntry[];
  onRestore?: (entry: ItemHistoryEntry) => void;
  canRestore?: (entry: ItemHistoryEntry) => boolean;
}) {
  const [kind, setKind] = React.useState<ItemHistoryKindFilter>("all");
  const [itemName, setItemName] = React.useState("");
  const nameOptions = React.useMemo(() => itemHistoryNameOptions(entries, kind), [entries, kind]);
  const kindCounts = React.useMemo(() => itemHistoryKindCounts(entries, itemName), [entries, itemName]);
  const visible = React.useMemo(
    () => filterItemHistory(entries, kind, itemName),
    [entries, kind, itemName],
  );
  const itemTotal = React.useMemo(
    () => entries.filter((entry) => kind === "all" || entry.kind === kind).length,
    [entries, kind],
  );
  const filtersActive = kind !== "all" || itemName.trim().length > 0;
  const resetFilters = () => {
    setKind("all");
    setItemName("");
  };

  React.useEffect(() => {
    if (!itemName) return;
    const wanted = itemName.trim().replace(/\s+/g, " ").toLowerCase();
    const present = nameOptions.some(
      (option) => option.name.trim().replace(/\s+/g, " ").toLowerCase() === wanted,
    );
    if (!present) setItemName("");
  }, [itemName, nameOptions]);

  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="pantry-history-title" className="mt-8">
      <details className="rounded-3xl border border-line bg-surface/60 px-4 py-3 shadow-card sm:px-5">
        <summary
          id="pantry-history-title"
          className="flex min-h-11 cursor-pointer select-none items-center text-sm font-semibold text-ink"
        >
          All item history <span className="font-bold text-faint">({entries.length})</span>
        </summary>
        <p className="mt-1 text-[11px] leading-relaxed text-faint">
          Every Pantry stock change, newest first, including items deleted from Pantry.
        </p>
        <div className="mt-3 space-y-2.5">
          <div>
            <label
              htmlFor="pantry-history-item-filter"
              className="block text-[11px] font-semibold text-muted"
            >
              Item name
            </label>
            <select
              id="pantry-history-item-filter"
              aria-label="Filter history by item name"
              value={itemName}
              onChange={(event) => setItemName(event.target.value)}
              className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink"
            >
              <option value="">All items ({itemTotal})</option>
              {nameOptions.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.name} ({option.count})
                </option>
              ))}
            </select>
          </div>
          <div
            role="group"
            aria-label="Filter history by change type"
            className="flex flex-wrap gap-2"
          >
            {ITEM_HISTORY_KIND_FILTERS.map((filter) => {
              const selected = kind === filter.id;
              const count = kindCounts[filter.id];
              return (
                <button
                  key={filter.id}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${filter.label}: ${count} ${count === 1 ? "change" : "changes"}`}
                  onClick={() => setKind(filter.id)}
                  className={cn(
                    "inline-flex h-11 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-bold transition",
                    selected
                      ? "border-accent/50 bg-accent text-accent-ink"
                      : "border-line bg-canvas/45 text-muted hover:border-line-strong hover:text-ink",
                  )}
                >
                  {filter.label}
                  <span
                    className={cn(
                      "text-[10.5px] font-bold tabular-nums",
                      selected ? "text-accent-ink/75" : "text-faint",
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          {filtersActive ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" data-history-filter-status className="text-[11px] text-muted">
                Showing {visible.length} of {entries.length} {entries.length === 1 ? "change" : "changes"}.
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetFilters}
                className="h-11 shrink-0 px-3 text-xs"
              >
                Reset filters
              </Button>
            </div>
          ) : null}
          {visible.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
              No history rows match these filters. Pick another type or item name, or reset the filters.
            </p>
          ) : (
            <ItemHistoryList
              entries={visible}
              ariaLabel="Pantry item history"
              showItemTitle
              onRestore={onRestore}
              canRestore={canRestore}
            />
          )}
        </div>
      </details>
    </section>
  );
}

/** Per-card item history, shown inside a Pantry row. */
export function PantryRowHistory({
  title,
  entries,
  onRestore,
  canRestore,
}: {
  title: string;
  entries: ItemHistoryEntry[];
  onRestore?: (entry: ItemHistoryEntry) => void;
  canRestore?: (entry: ItemHistoryEntry) => boolean;
}) {
  if (entries.length === 0) return null;
  return (
    <details className="mx-4 mb-4 rounded-2xl border border-line/70 bg-canvas/25 px-3.5 py-2.5 sm:mx-5">
      <summary className="cursor-pointer select-none text-xs font-semibold text-muted">
        Item history ({entries.length})
      </summary>
      <div className="mt-2.5">
        <ItemHistoryList
          entries={entries}
          ariaLabel={`Item history for ${title}`}
          onRestore={onRestore}
          canRestore={canRestore}
        />
      </div>
    </details>
  );
}
