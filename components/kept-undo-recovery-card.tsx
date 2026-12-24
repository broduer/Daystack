"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useOptionalApp } from "@/components/app-provider";
import { useOptionalToast } from "@/components/ui/toast";
import {
  BULK_CARDS_UNDO_FAILURE_DESCRIPTION,
  BULK_CARDS_UNDO_SUCCESS,
  bulkCardsUndoFailureTitle,
} from "@/lib/kept-action-undo";
import {
  clearBrowserStorageValue,
  getBrowserUndoStorage,
} from "@/lib/browser-storage";
import {
  formatKeptUndoTimeLeft,
  keptUndoStorageKey,
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import { SHOPPING_TRIP_SUMMARY_CHANGED_EVENT } from "@/lib/shopping-trip";

/** Undo button for an active bulk copy; mounted only when that copy exists. */
function BulkRecoveryUndoAction({
  label,
  slotId,
  onDone,
}: {
  label: string;
  slotId: "bulkCards" | "reviewBulkMove";
  onDone?: () => void;
}) {
  const app = useOptionalApp();
  const toastContext = useOptionalToast();
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={!app}
      onClick={() => {
        if (!app) return;
        if (app.undoKeptAction(slotId)) {
          toastContext?.toast(BULK_CARDS_UNDO_SUCCESS);
        } else {
          toastContext?.toast({
            title: bulkCardsUndoFailureTitle(slotId === "bulkCards" ? undefined : "move"),
            description: BULK_CARDS_UNDO_FAILURE_DESCRIPTION,
            tone: "danger",
          });
        }
        onDone?.();
      }}
      aria-label={`Undo kept copy: ${label}`}
      className="h-11 shrink-0 px-3 text-xs"
    >
      Undo
    </Button>
  );
}

/** Presentational list of active kept Undo copies with time left and Clear. */
export function KeptUndoRecoveryList({
  entries,
  nowMs,
  onClear,
  onUndoDone,
}: {
  entries: KeptUndoRecoveryEntry[];
  nowMs: number;
  onClear: (id: KeptUndoRecoveryId) => void;
  onUndoDone?: () => void;
}) {
  return (
    <>
      {entries.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
          No kept Undo copies are active. Cleared logs, deleted items, restock changes, shopping
          changes, card edits, repeat changes, completed cards, splits, Pantry adds, bulk changes,
          Week review bulk moves, and restore snapshots show here for 24 hours.
        </p>
      ) : (
        <ul className="mt-4 space-y-2" aria-label="Active kept Undo copies">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-ink">{entry.label}</p>
                  <span className="rounded-full border border-line bg-canvas/45 px-2 py-0.5 text-[10.5px] font-bold text-muted">
                    {formatKeptUndoTimeLeft(entry.expiresAt, nowMs)}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  Restores {entry.restores}.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {entry.id === "bulkCards" || entry.id === "reviewBulkMove" ? (
                  <BulkRecoveryUndoAction
                    label={entry.label}
                    slotId={entry.id}
                    onDone={onUndoDone}
                  />
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onClear(entry.id)}
                  aria-label={`Clear kept Undo: ${entry.label}`}
                  className="h-11 shrink-0 px-3 text-xs"
                >
                  Clear
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Settings Recovery card. It loads every active kept Undo copy, follows storage
 * changes, updates the time left, and never lists an expired copy.
 */
export function KeptUndoRecoveryCard() {
  const [entries, setEntries] = React.useState<KeptUndoRecoveryEntry[]>([]);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  const refresh = React.useCallback(() => {
    const now = new Date();
    setNowMs(now.getTime());
    let next: KeptUndoRecoveryEntry[] = [];
    try {
      next = loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), now);
    } catch {
      next = [];
    }
    setEntries(next);
  }, []);

  React.useEffect(() => {
    refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || Object.values(KEPT_UNDO_KEYS).includes(event.key as never)) {
        refresh();
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, refresh);
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, refresh);
      window.clearInterval(timer);
    };
  }, [refresh]);

  // Remove expired entries at their exact 24-hour boundary, not on the next tick.
  React.useEffect(() => {
    if (entries.length === 0) return;
    const soonestExpiry = Math.min(...entries.map((entry) => entry.expiresAt));
    const delay = Math.max(0, Math.min(soonestExpiry - Date.now() + 25, 2_147_483_647));
    const timer = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timer);
  }, [entries, refresh]);

  const handleClear = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      clearBrowserStorageValue(keptUndoStorageKey(id));
      refresh();
    },
    [refresh],
  );

  return (
    <section
      aria-labelledby="settings-recovery-title"
      className="mt-7 rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-6"
    >
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">Recovery</p>
      <h2
        id="settings-recovery-title"
        className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink"
      >
        Kept Undo copies.
      </h2>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
        Every active Undo copy is kept for 24 hours. Clear one here to remove it right away.
      </p>
      <KeptUndoRecoveryList
        entries={entries}
        nowMs={nowMs}
        onClear={handleClear}
        onUndoDone={refresh}
      />
    </section>
  );
}
