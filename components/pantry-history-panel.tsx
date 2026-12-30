"use client";

import { ItemHistoryList } from "@/components/item-history-list";
import type { ItemHistoryEntry } from "@/lib/item-history";

/** All Pantry item history, collapsed under one summary line. */
export function PantryHistoryPanel({
  entries,
  onRestore,
  canRestore,
}: {
  entries: ItemHistoryEntry[];
  onRestore?: (entry: ItemHistoryEntry) => void;
  canRestore?: (entry: ItemHistoryEntry) => boolean;
}) {
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="pantry-history-title" className="mt-8">
      <details className="rounded-3xl border border-line bg-surface/60 px-4 py-3 shadow-card sm:px-5">
        <summary
          id="pantry-history-title"
          className="cursor-pointer select-none text-sm font-semibold text-ink"
        >
          All item history <span className="font-bold text-faint">({entries.length})</span>
        </summary>
        <p className="mt-1 text-[11px] leading-relaxed text-faint">
          Every Pantry stock change, newest first, including items deleted from Pantry.
        </p>
        <div className="mt-3">
          <ItemHistoryList
            entries={entries}
            ariaLabel="Pantry item history"
            showItemTitle
            onRestore={onRestore}
            canRestore={canRestore}
          />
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
