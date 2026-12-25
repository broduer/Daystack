"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { RestorePreview } from "@/components/restore-preview";
import { KeptUndoPreviewPanel } from "@/components/kept-undo-preview-dialog";
import { useOptionalApp } from "@/components/app-provider";
import { useOptionalToast } from "@/components/ui/toast";
import { useKeptUndoRecovery } from "@/components/use-kept-undo-recovery";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import { skippedUndoAllCopyKey } from "@/lib/kept-undo-skipped";
import {
  keptUndoFailureDescription,
  keptUndoOutcomeToast,
} from "@/lib/kept-undo";
import {
  formatKeptUndoMadeAt,
  formatKeptUndoTimeLeft,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import {
  buildKeptUndoBatchPreview,
  keptUndoPreviewTarget,
  readKeptUndoPreviewLocal,
  type KeptUndoBatchPreviewResult,
} from "@/lib/kept-undo-preview";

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

/** Read-only preview toggle for one Recovery row. */
function RecoveryPreviewButton({
  entry,
  onToggle,
  open,
}: {
  entry: KeptUndoRecoveryEntry;
  onToggle: () => void;
  open: boolean;
}) {
  const app = useOptionalApp();
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={!app}
      onClick={onToggle}
      aria-label={`Preview kept Undo: ${entry.label}`}
      aria-expanded={open}
      data-kept-undo-preview-toggle
      className="h-11 shrink-0 px-3 text-xs"
    >
      {open ? "Hide" : "Preview"}
    </Button>
  );
}

function KeptUndoRecoveryRow({
  entry,
  nowMs,
  skipped,
  onClear,
  onUndoDone,
}: {
  entry: KeptUndoRecoveryEntry;
  nowMs: number;
  skipped: boolean;
  onClear: (id: KeptUndoRecoveryId) => void;
  onUndoDone?: () => void;
}) {
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const togglePreview = React.useCallback(() => {
    setPreviewOpen((open) => !open);
  }, []);

  return (
    <li
      data-kept-undo-history-row={entry.id}
      className="rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-full sm:basis-auto">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-ink">{entry.label}</p>
            <span className="rounded-full border border-line bg-canvas/45 px-2 py-0.5 text-[10.5px] font-bold text-muted">
              {formatKeptUndoTimeLeft(entry.expiresAt, nowMs)}
            </span>
            {skipped ? (
              <span
                data-kept-undo-skipped-badge
                className="rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[10.5px] font-bold text-warn"
              >
                Skipped
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            Restores {entry.restores}.
          </p>
          <p className="mt-0.5 text-[11px] text-faint" data-kept-undo-made>
            {formatKeptUndoMadeAt(entry.savedAt)}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center justify-end gap-1.5 sm:w-auto">
          <RecoveryPreviewButton
            entry={entry}
            onToggle={togglePreview}
            open={previewOpen}
          />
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
      </div>
      {previewOpen ? (
        <div className="mt-2 w-full" data-kept-undo-preview>
          <KeptUndoPreviewPanel
            target={keptUndoPreviewTarget(entry)}
            titleId={`kept-undo-preview-${entry.id}`}
          />
        </div>
      ) : null}
    </li>
  );
}

/** Presentational Undo history list: newest copy first, made time, and time left. */
function KeptUndoRecoveryList({
  entries,
  nowMs,
  skippedCopyKeys,
  onClear,
  onUndoDone,
}: {
  entries: KeptUndoRecoveryEntry[];
  nowMs: number;
  skippedCopyKeys: ReadonlySet<string>;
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
            <KeptUndoRecoveryRow
              key={entry.id}
              entry={entry}
              nowMs={nowMs}
              skipped={skippedCopyKeys.has(skippedUndoAllCopyKey(entry))}
              onClear={onClear}
              onUndoDone={onUndoDone}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function batchPreviewNote(continueMode: boolean, hasEntries: boolean): string {
  if (!hasEntries) {
    return "No copies are ready to restore. Skipped copies stay skipped.";
  }
  return continueMode
    ? "Nothing is written until you press Continue. Only the changes shown here are restored."
    : "Nothing is written until you press Undo all. Only the changes shown here are restored.";
}

/**
 * Settings Recovery card. It lists active copies newest first, follows storage
 * changes, previews each row and the whole batch without changing data, saves
 * skipped copies across reloads and tabs, and runs Undo all and Continue
 * through one orchestration hook.
 */
export function KeptUndoRecoveryCard() {
  const app = useOptionalApp();
  const toastContext = useOptionalToast();
  const {
    entries,
    nowMs,
    undoAllMessage,
    canContinue,
    eligibleEntries,
    batchEntries,
    batchSkippedLabels,
    skippedCopyKeys,
    handleClear,
    handleUndoDone,
    handleUndoAll,
    handleContinue,
  } = useKeptUndoRecovery({ app, toastContext });
  const [batchPreviewOpen, setBatchPreviewOpen] = React.useState(false);

  // Recompute while open so changed data, a replaced copy, or a new skip
  // never leaves an old batch preview on screen.
  let batchPreview: KeptUndoBatchPreviewResult | null = null;
  if (batchPreviewOpen && app && entries.length > 0) {
    const storage = getBrowserUndoStorage();
    const readRaw = (key: string): string | null => {
      if (!storage) throw new Error("Undo storage is unavailable.");
      return storage.getItem(key);
    };
    batchPreview = buildKeptUndoBatchPreview({
      entries: batchEntries.map((entry) => ({
        id: entry.id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        label: entry.label,
      })),
      skipped: batchSkippedLabels,
      local: readKeptUndoPreviewLocal(app),
      readRaw,
    });
  }
  const stoppedEntry = batchPreview?.stopped
    ? batchEntries.find((entry) => entry.id === batchPreview?.stopped?.id)
    : undefined;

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
        Every active Undo copy is kept for 24 hours. Preview shows what an Undo will restore without
        changing anything. Preview batch shows the combined result before Undo all or Continue runs.
        Undo puts it back. Clear removes the copy right away. Undo all runs the list from newest to
        oldest. If a copy cannot restore, Undo all stops and says why. Continue skips that copy and
        undoes the older usable copies.
      </p>
      {entries.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Undo history</h3>
            <p className="mt-0.5 text-[11px] text-faint">Newest copies first.</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!app}
              onClick={() => setBatchPreviewOpen((open) => !open)}
              aria-expanded={batchPreviewOpen}
              data-kept-undo-batch-preview-toggle
              className="h-11 shrink-0 px-3 text-xs"
            >
              {batchPreviewOpen ? "Hide preview" : "Preview batch"}
            </Button>
            {canContinue ? (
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
        </div>
      ) : null}
      {batchPreviewOpen && batchPreview ? (
        <div className="mt-3 space-y-2" data-kept-undo-batch-preview>
          {batchPreview.skipped.length > 0 ? (
            <p
              data-kept-undo-batch-skipped
              className="rounded-2xl border border-line/70 bg-canvas/40 px-3 py-2 text-[11px] font-semibold leading-relaxed text-muted"
            >
              Skipped copies:{" "}
              <span className="text-ink">{batchPreview.skipped.join(", ")}</span>.
            </p>
          ) : null}
          <RestorePreview
            preview={batchPreview.preview}
            titleId="kept-undo-batch-preview-title"
            note={batchPreviewNote(canContinue, batchEntries.length > 0)}
            emptyText={
              batchEntries.length === 0
                ? "No copies to restore in this batch."
                : "No changes. The copies match what is already here."
            }
          />
          {batchPreview.stopped ? (
            <p
              role="status"
              data-kept-undo-batch-stopped
              className="rounded-2xl border border-danger/30 bg-danger/[0.06] px-3 py-2 text-[11px] leading-relaxed text-muted"
            >
              Stops at{" "}
              <span className="font-semibold text-ink">{batchPreview.stopped.label}</span>:{" "}
              {keptUndoFailureDescription(batchPreview.stopped.reason, {
                failureChanged:
                  stoppedEntry?.copy.failureChanged ?? "This kept copy could not restore.",
              })}
            </p>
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
        skippedCopyKeys={skippedCopyKeys}
        onClear={handleClear}
        onUndoDone={handleUndoDone}
      />
    </section>
  );
}
