"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useOptionalApp } from "@/components/app-provider";
import { useOptionalToast } from "@/components/ui/toast";
import {
  clearBrowserStorageValue,
  getBrowserUndoStorage,
} from "@/lib/browser-storage";
import {
  keptUndoFailureDescription,
  keptUndoOutcomeToast,
  type KeptUndoAllResult,
} from "@/lib/kept-undo";
import {
  formatKeptUndoMadeAt,
  formatKeptUndoTimeLeft,
  keptUndoStorageKey,
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import { SHOPPING_TRIP_SUMMARY_CHANGED_EVENT } from "@/lib/shopping-trip";

/** Undo button for one active copy; every row uses its own slot metadata. */
function RecoveryUndoAction({
  entry,
  onDone,
}: {
  entry: KeptUndoRecoveryEntry;
  onDone?: () => void;
}) {
  const app = useOptionalApp();
  const toastContext = useOptionalToast();
  const token = app ? app.getKeptUndoCopyToken(entry.id) : null;
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={!app || !token}
      onClick={() => {
        if (!app || !token) return;
        const outcome = app.undoKeptCopy(entry.id, token);
        toastContext?.toast(keptUndoOutcomeToast(outcome, entry.copy));
        onDone?.();
      }}
      aria-label={`Undo kept copy: ${entry.label}`}
      className="h-11 shrink-0 px-3 text-xs"
    >
      Undo
    </Button>
  );
}

/** Presentational Undo history list: newest copy first, made time, and time left. */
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
          Week review bulk moves, shopping trips, and restore snapshots show here for 24 hours.
        </p>
      ) : (
        <ul className="mt-3 space-y-2" aria-label="Undo history" data-kept-undo-history>
          {entries.map((entry) => (
            <li
              key={entry.id}
              data-kept-undo-history-row={entry.id}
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
                <p className="mt-0.5 text-[11px] text-faint" data-kept-undo-made>
                  {formatKeptUndoMadeAt(entry.savedAt)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <RecoveryUndoAction entry={entry} onDone={onUndoDone} />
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

interface UndoAllCandidate {
  entry: KeptUndoRecoveryEntry;
  token: string | null;
}

interface SkippedUndoAllCopy {
  id: KeptUndoRecoveryId;
  token: string | null;
  savedAt: string;
  label: string;
}

interface PendingUndoAll {
  stopped: SkippedUndoAllCopy;
  remaining: UndoAllCandidate[];
}

function undoAllCopyKey(copy: { id: KeptUndoRecoveryId; token: string | null }): string {
  return copy.token ? `${copy.id}@${copy.token}` : copy.id;
}

function formatSkippedCopyLabels(labels: readonly string[]): string {
  const unique = labels.filter((label, index) => labels.indexOf(label) === index);
  if (unique.length === 0) return "";
  if (unique.length === 1) return unique[0]!;
  return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]!}`;
}

function undoAllFinishedMessage(undone: number, skippedLabels: readonly string[]): string {
  const skipped = formatSkippedCopyLabels(skippedLabels);
  const base =
    undone === 0
      ? "No more copies to undo."
      : undone === 1
        ? "1 kept copy undone."
        : `${undone} kept copies undone.`;
  return skipped ? `Skipped ${skipped}. ${base}` : base;
}

function undoAllStoppedMessage(
  undone: number,
  total: number,
  label: string,
  description: string,
  skippedLabels: readonly string[],
): string {
  const skipped = formatSkippedCopyLabels(skippedLabels);
  const skippedPart = skipped ? ` Skipped ${skipped}.` : "";
  return `Undid ${undone} of ${total}.${skippedPart} Stopped at ${label}: ${description}`;
}

/**
 * Settings Recovery card. It loads the Undo history newest first, follows
 * storage changes, updates the time left, never lists an expired copy, and
 * runs one plain "Undo all" that stops at the first copy that cannot restore.
 * Continue skips the stopped copy and runs the older copies that remain.
 */
export function KeptUndoRecoveryCard() {
  const app = useOptionalApp();
  const toastContext = useOptionalToast();
  const [entries, setEntries] = React.useState<KeptUndoRecoveryEntry[]>([]);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [undoAllMessage, setUndoAllMessage] = React.useState<string | null>(null);
  const [skippedCopies, setSkippedCopies] = React.useState<SkippedUndoAllCopy[]>([]);
  const [pendingUndoAll, setPendingUndoAll] = React.useState<PendingUndoAll | null>(null);
  const undoingAllRef = React.useRef(false);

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
    const onCopiesChanged = () => {
      setUndoAllMessage(null);
      if (undoingAllRef.current) return;
      refresh();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || Object.values(KEPT_UNDO_KEYS).includes(event.key as never)) {
        onCopiesChanged();
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onCopiesChanged);
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onCopiesChanged);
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

  const tokenFor = React.useCallback(
    (id: KeptUndoRecoveryId): string | null => app?.getKeptUndoCopyToken(id) ?? null,
    [app],
  );

  const skippedKeys = React.useMemo(
    () => new Set(skippedCopies.map(undoAllCopyKey)),
    [skippedCopies],
  );
  const eligibleEntries = React.useMemo(
    () =>
      entries.filter(
        (entry) =>
          !skippedKeys.has(
            undoAllCopyKey({ id: entry.id, token: tokenFor(entry.id) }),
          ),
      ),
    [entries, skippedKeys, tokenFor],
  );
  const pendingCandidates = React.useMemo(() => {
    if (!pendingUndoAll) return [];
    return pendingUndoAll.remaining.filter((candidate) => {
      if (
        skippedKeys.has(
          undoAllCopyKey({ id: candidate.entry.id, token: candidate.token }),
        )
      ) {
        return false;
      }
      if (!entries.some((entry) => entry.id === candidate.entry.id)) return false;
      return tokenFor(candidate.entry.id) === candidate.token;
    });
  }, [pendingUndoAll, skippedKeys, entries, tokenFor]);

  const handleClear = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      clearBrowserStorageValue(keptUndoStorageKey(id));
      setUndoAllMessage(null);
      setPendingUndoAll(null);
      refresh();
    },
    [refresh],
  );

  const handleUndoDone = React.useCallback(() => {
    setUndoAllMessage(null);
    setPendingUndoAll(null);
    refresh();
  }, [refresh]);

  const applyUndoAllResult = React.useCallback(
    (
      result: KeptUndoAllResult,
      candidates: UndoAllCandidate[],
      skipped: SkippedUndoAllCopy[],
    ) => {
      const skippedLabels = skipped.map((copy) => copy.label);
      if (result.stopped) {
        const stoppedIndex = candidates.findIndex(
          (candidate) =>
            candidate.entry.id === result.stopped!.id &&
            candidate.entry.savedAt === result.stopped!.savedAt,
        );
        const stoppedCandidate =
          stoppedIndex >= 0
            ? candidates[stoppedIndex]
            : candidates.find((candidate) => candidate.entry.id === result.stopped!.id);
        const stoppedEntry = stoppedCandidate?.entry;
        const label = stoppedEntry?.label ?? result.stopped.id;
        const stoppedToken = stoppedCandidate?.token ?? tokenFor(result.stopped.id);
        const description = keptUndoFailureDescription(
          result.stopped.outcome.reason,
          stoppedEntry?.copy ?? { failureChanged: "This kept copy could not restore." },
        );
        const remaining = stoppedIndex >= 0 ? candidates.slice(stoppedIndex + 1) : [];
        setPendingUndoAll(
          remaining.length > 0
            ? {
                stopped: {
                  id: result.stopped.id,
                  token: stoppedToken,
                  savedAt: result.stopped.savedAt,
                  label,
                },
                remaining,
              }
            : null,
        );
        setUndoAllMessage(
          undoAllStoppedMessage(result.undone, result.total, label, description, skippedLabels),
        );
        toastContext?.toast({
          title: "Could not undo all copies",
          description: `${label}: ${description}`,
          tone: "danger",
        });
        return;
      }
      setPendingUndoAll(null);
      const message = undoAllFinishedMessage(result.undone, skippedLabels);
      setUndoAllMessage(message);
      if (result.undone > 0) {
        toastContext?.toast({
          title: "Kept copies undone",
          description: message,
          tone: "success",
        });
      } else if (skippedLabels.length > 0) {
        toastContext?.toast({
          title: "No more copies to undo",
          description: message,
          tone: "default",
        });
      }
    },
    [toastContext, tokenFor],
  );

  const runUndoAllCandidates = React.useCallback(
    (candidates: UndoAllCandidate[], skipped: SkippedUndoAllCopy[]) => {
      if (!app) return null;
      const skippedSet = new Set(skipped.map(undoAllCopyKey));
      const list = candidates.filter(
        (candidate) =>
          !skippedSet.has(
            undoAllCopyKey({ id: candidate.entry.id, token: candidate.token }),
          ),
      );
      let result: KeptUndoAllResult = { undone: 0, total: 0 };
      if (list.length > 0) {
        const commands = list.map(({ entry, token }) => ({
          id: entry.id,
          savedAt: entry.savedAt,
          token,
        }));
        undoingAllRef.current = true;
        try {
          result = app.undoAllKeptCopies(commands);
        } finally {
          undoingAllRef.current = false;
        }
      }
      // Storage events from the run were deferred; refresh the list once at the end.
      refresh();
      return { result, candidates: list };
    },
    [app, refresh],
  );

  const handleUndoAll = React.useCallback(() => {
    if (!app || eligibleEntries.length === 0) return;
    const candidates = eligibleEntries.map((entry) => ({
      entry,
      token: tokenFor(entry.id),
    }));
    const batch = runUndoAllCandidates(candidates, skippedCopies);
    if (!batch) return;
    applyUndoAllResult(batch.result, batch.candidates, skippedCopies);
  }, [app, eligibleEntries, skippedCopies, tokenFor, runUndoAllCandidates, applyUndoAllResult]);

  const handleContinue = React.useCallback(() => {
    if (!app || !pendingUndoAll || pendingCandidates.length === 0) return;
    const skipped = [...skippedCopies, pendingUndoAll.stopped];
    setSkippedCopies(skipped);
    const batch = runUndoAllCandidates(pendingCandidates, skipped);
    if (!batch) return;
    applyUndoAllResult(batch.result, batch.candidates, skipped);
  }, [
    app,
    pendingUndoAll,
    pendingCandidates,
    skippedCopies,
    runUndoAllCandidates,
    applyUndoAllResult,
  ]);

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
        Every active Undo copy is kept for 24 hours. Undo puts it back. Clear removes the copy right
        away. Undo all runs the list from newest to oldest. If a copy cannot restore, Undo all stops
        and says why. Continue skips that copy and undoes the older usable copies.
      </p>
      {entries.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Undo history</h3>
            <p className="mt-0.5 text-[11px] text-faint">Newest copies first.</p>
          </div>
          {pendingUndoAll && pendingCandidates.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!app}
              onClick={handleContinue}
              className="h-11 shrink-0 px-4 text-xs"
            >
              Continue
            </Button>
          ) : eligibleEntries.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!app}
              onClick={handleUndoAll}
              className="h-11 shrink-0 px-4 text-xs"
            >
              Undo all
            </Button>
          ) : null}
        </div>
      ) : null}
      {undoAllMessage ? (
        <p
          role="status"
          data-kept-undo-all-message
          className="mt-3 rounded-2xl border border-line/70 bg-canvas/40 px-3 py-2 text-[11px] leading-relaxed text-muted"
        >
          {undoAllMessage}
        </p>
      ) : null}
      <KeptUndoRecoveryList
        entries={entries}
        nowMs={nowMs}
        onClear={handleClear}
        onUndoDone={handleUndoDone}
      />
    </section>
  );
}
