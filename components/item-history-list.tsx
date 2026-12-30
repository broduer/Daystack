"use client";

import { formatShortDate, formatTime, parseIso } from "@/lib/dates";
import { describeItemHistoryEntry, type ItemHistoryEntry } from "@/lib/item-history";

/** A card or Pantry item's recorded changes, newest first. */
export function ItemHistoryList({
  entries,
  ariaLabel,
  showItemTitle = false,
  onRestore,
  canRestore,
}: {
  entries: ItemHistoryEntry[];
  ariaLabel: string;
  showItemTitle?: boolean;
  onRestore?: (entry: ItemHistoryEntry) => void;
  canRestore?: (entry: ItemHistoryEntry) => boolean;
}) {
  if (entries.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
        No changes recorded for this item yet.
      </p>
    );
  }
  return (
    <ul aria-label={ariaLabel} className="space-y-1.5">
      {entries.map((entry) => {
        const summary = describeItemHistoryEntry(entry);
        const changedAt = parseIso(entry.changedAt);
        const restorable =
          Boolean(onRestore) &&
          (entry.kind === "used" || entry.kind === "deleted") &&
          (canRestore ? canRestore(entry) : true);
        return (
          <li
            key={entry.id}
            className="flex items-start justify-between gap-3 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2.5"
          >
            <div className="min-w-0 flex-1">
              {showItemTitle ? (
                <p className="break-words text-[11px] font-bold uppercase tracking-[0.1em] text-faint">
                  {entry.itemTitle}
                </p>
              ) : null}
              <p className="break-words text-sm font-semibold text-ink/90">
                {summary.title} · {summary.quantityChange}
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-muted">{summary.expiryChange}</p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <time
                dateTime={entry.changedAt}
                className="text-right text-[11px] font-semibold leading-relaxed text-faint"
              >
                {changedAt ? `${formatShortDate(changedAt)} · ${formatTime(changedAt)}` : entry.changedAt}
              </time>
              {restorable && onRestore ? (
                <button
                  type="button"
                  onClick={() => onRestore(entry)}
                  aria-label={`Restore ${entry.itemTitle} from item history`}
                  title="Restore with old stock and expiry"
                  className="inline-flex min-h-11 items-center rounded-full border border-accent/25 bg-accent/[0.08] px-3 text-[11px] font-bold text-accent transition hover:border-accent/40 hover:bg-accent/[0.14] active:scale-95"
                >
                  Restore
                </button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
