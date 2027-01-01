"use client";

import * as React from "react";
import { ItemHistoryList } from "@/components/item-history-list";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { clearKeptUndoOutcomeToast } from "@/lib/kept-undo-catalog";
import type { KeptClearUndoInfo, KeptUndoOutcome } from "@/lib/kept-undo";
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
  keptUndo = null,
  onClear,
  onUndoClear,
  getUndoToken,
}: {
  entries: ItemHistoryEntry[];
  onRestore?: (entry: ItemHistoryEntry) => void;
  canRestore?: (entry: ItemHistoryEntry) => boolean;
  keptUndo?: KeptClearUndoInfo | null;
  onClear: (expected: ItemHistoryEntry[]) => boolean;
  onUndoClear: (expectedToken?: string) => KeptUndoOutcome;
  getUndoToken: () => string | null;
}) {
  const { toast } = useToast();
  const { runWithKeptCopy, keptCopyActions } = useKeptActionToast();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const summaryRef = React.useRef<HTMLElement>(null);
  const focusSummaryAfterClear = React.useRef(false);
  React.useEffect(() => {
    if (!confirmOpen && focusSummaryAfterClear.current) {
      focusSummaryAfterClear.current = false;
      summaryRef.current?.focus();
    }
  }, [confirmOpen]);
  const [pendingClear, setPendingClear] = React.useState<ItemHistoryEntry[]>([]);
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

  if (entries.length === 0 && !keptUndo) return null;
  const handleClear = () => {
    const count = pendingClear.length;
    const { result, keptToken } = runWithKeptCopy("itemHistoryClear", () => onClear(pendingClear), getUndoToken);
    focusSummaryAfterClear.current = true;
    setConfirmOpen(false);
    if (!result) {
      toast({ title: "Could not clear item history", description: "History changed or browser storage is full or blocked. Nothing was cleared.", tone: "danger" });
      return;
    }
    toast({
      title: "Item history cleared",
      description: `${count} ${count === 1 ? "row" : "rows"} cleared. Undo is kept for 24 hours.`,
      tone: "success",
      duration: 7000,
      ...keptCopyActions("itemHistoryClear", keptToken, (token) => toast(clearKeptUndoOutcomeToast("itemHistoryClear", count, onUndoClear(token)))),
    });
  };
  return (
    <>
    <section aria-labelledby="pantry-history-title" className="mt-8">
      <details className="rounded-3xl border border-line bg-surface/60 px-4 py-3 shadow-card sm:px-5">
        <summary
          ref={summaryRef}
          id="pantry-history-title"
          className="flex min-h-11 cursor-pointer select-none items-center text-sm font-semibold text-ink"
        >
          All item history <span className="font-bold text-faint">({entries.length})</span>
        </summary>
        <p className="mt-1 text-[11px] leading-relaxed text-faint">
          Every Pantry stock change, newest first, including items deleted from Pantry.
        </p>
        {entries.length === 0 ? <p className="mt-2 text-xs text-muted">Item history is empty. The last clear is kept for Undo.</p> : <div className="mt-3 space-y-2.5">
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
          <Button type="button" variant="ghost" size="sm" onClick={() => { setPendingClear(entries); setConfirmOpen(true); }} className="h-11 px-3 text-xs text-danger">
            Clear item history
          </Button>
        </div>}
      </details>
    </section>
    <ConfirmDialog
      open={confirmOpen}
      onClose={() => setConfirmOpen(false)}
      title="Clear item history?"
      description={`This removes all ${pendingClear.length} ${pendingClear.length === 1 ? "row" : "rows"}, including rows hidden by filters. Pantry items stay as they are. Undo keeps newer history too when all rows fit in the 100-row limit.`}
      confirmLabel="Clear history"
      onConfirm={handleClear}
    />
    </>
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
