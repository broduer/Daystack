"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { RestorePreview } from "@/components/restore-preview";
import { KeptUndoPreviewPanel } from "@/components/kept-undo-preview-dialog";
import { useOptionalApp } from "@/components/app-provider";
import { useOptionalToast } from "@/components/ui/toast";
import {
  useKeptUndoRecovery,
  type KeptUndoBatchCheck,
} from "@/components/use-kept-undo-recovery";
import { skippedUndoAllCopyKey } from "@/lib/kept-undo-skipped";
import { keptUndoOutcomeToast } from "@/lib/kept-undo";
import {
  formatKeptUndoMadeAt,
  formatKeptUndoTimeLeft,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import {
  keptUndoPreviewRuntime,
  keptUndoPreviewTarget,
  preflightKeptUndoBatch,
  type KeptUndoBatchPreflightResult,
} from "@/lib/kept-undo-preview";

function toBatchPreflightEntries(entries: readonly KeptUndoRecoveryEntry[]) {
  return entries.map((entry) => ({
    id: entry.id,
    savedAt: entry.savedAt,
    fingerprint: entry.fingerprint,
    label: entry.label,
    failureChanged: entry.copy.failureChanged,
  }));
}

/** Undo button for one active copy; every row uses its own slot metadata. */
function CopyUndoButton({
  entry,
  onDone,
  scope = "history",
}: {
  entry: KeptUndoRecoveryEntry;
  onDone?: (id: KeptUndoRecoveryId) => void;
  scope?: "history" | "batch";
}) {
  const app = useOptionalApp();
  const toastContext = useOptionalToast();
  const token = app ? app.getKeptUndoCopyToken(entry.id) : null;
  const inBatch = scope === "batch";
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
        onDone?.(entry.id);
      }}
      aria-label={
        inBatch ? `Undo copy in batch: ${entry.label}` : `Undo kept copy: ${entry.label}`
      }
      {...(inBatch ? { "data-kept-undo-batch-row-undo": "" } : {})}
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

/** One copy row inside the batch preview panel with its own Preview and Undo. */
function BatchCopyRow({
  entry,
  nowMs,
  skipped,
  onUndoDone,
}: {
  entry: KeptUndoRecoveryEntry;
  nowMs: number;
  skipped: boolean;
  onUndoDone?: (id: KeptUndoRecoveryId) => void;
}) {
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const togglePreview = React.useCallback(() => {
    setPreviewOpen((open) => !open);
  }, []);

  return (
    <li
      data-kept-undo-batch-row={entry.id}
      className="rounded-xl border border-line/70 bg-canvas/30 px-2.5 py-2"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-full sm:basis-auto">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-xs font-semibold text-ink">{entry.label}</p>
            <span className="rounded-full border border-line bg-canvas/45 px-2 py-0.5 text-[10px] font-bold text-muted">
              {formatKeptUndoTimeLeft(entry.expiresAt, nowMs)}
            </span>
            {skipped ? (
              <span
                data-kept-undo-batch-skipped-badge
                className="rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[10px] font-bold text-warn"
              >
                Skipped
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Restores {entry.restores}.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center justify-end gap-1.5 sm:w-auto">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={togglePreview}
            aria-label={`Preview copy in batch: ${entry.label}`}
            aria-expanded={previewOpen}
            data-kept-undo-batch-row-preview
            className="h-11 shrink-0 px-3 text-xs"
          >
            {previewOpen ? "Hide" : "Preview"}
          </Button>
          <CopyUndoButton entry={entry} onDone={onUndoDone} scope="batch" />
        </div>
      </div>
      {previewOpen ? (
        <div className="mt-2 w-full" data-kept-undo-batch-row-preview-panel>
          <KeptUndoPreviewPanel
            target={keptUndoPreviewTarget(entry)}
            titleId={`kept-undo-batch-row-preview-${entry.id}`}
          />
        </div>
      ) : null}
    </li>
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
  onUndoDone?: (id: KeptUndoRecoveryId) => void;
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
          <CopyUndoButton entry={entry} onDone={onUndoDone} />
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
  onUndoDone?: (id: KeptUndoRecoveryId) => void;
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

function batchPreviewNote(
  continueMode: boolean,
  hasEntries: boolean,
  hasReady: boolean,
): string {
  if (!hasEntries) {
    return "No copies are ready to restore. Skipped copies stay skipped.";
  }
  if (!hasReady) {
    return "No copies are ready to restore. Copies that cannot restore are dropped with the reason.";
  }
  return continueMode
    ? "Nothing is written until you press Continue. Only the changes shown here are restored."
    : "Nothing is written until you press Undo all. Only the changes shown here are restored.";
}

/**
 * Settings Recovery card. It lists active copies newest first, follows storage
 * changes, previews each row and the whole batch without changing data, saves
 * skipped copies across reloads and tabs, and runs every batch action through
 * one orchestration hook and one fresh preflight check.
 */
export function KeptUndoRecoveryCard() {
  const app = useOptionalApp();
  const toastContext = useOptionalToast();
  // One preflight builder feeds both the read-only batch preview and every
  // batch action, from the header or from inside the panel.
  const checkBatch = React.useCallback(
    (list: readonly KeptUndoRecoveryEntry[]): KeptUndoBatchPreflightResult | null => {
      if (!app) return null;
      return preflightKeptUndoBatch({
        entries: toBatchPreflightEntries(list),
        ...keptUndoPreviewRuntime(app),
      });
    },
    [app],
  );
  const preflightBatch = React.useCallback(
    (list: readonly KeptUndoRecoveryEntry[]): KeptUndoBatchCheck =>
      checkBatch(list) ?? { ready: [], dropped: [] },
    [checkBatch],
  );
  const {
    entries,
    nowMs,
    undoAllMessage,
    canContinue,
    eligibleEntries,
    batchEntries,
    batchSkippedLabels,
    skippedCopyKeys,
    batchSkippedCopyKeys,
    batchDropped,
    clearBatchDropped,
    handleClear,
    handleUndoDone,
    handleUndoAll,
    handleContinue,
  } = useKeptUndoRecovery({ app, toastContext, preflightBatch });
  const [batchPreviewOpen, setBatchPreviewOpen] = React.useState(false);
  const [batchLive, setBatchLive] = React.useState("");
  const [skipLive, setSkipLive] = React.useState("");
  const skippedSignature = batchSkippedLabels.join("\u0000");
  const previousSkippedRef = React.useRef<string | null>(null);
  const skipBaselineReadyRef = React.useRef(false);

  React.useEffect(() => {
    if (!undoAllMessage) return;
    setBatchLive(undoAllMessage);
  }, [undoAllMessage]);

  // Announce skip changes on Settings as a polite status update. The global
  // skip notice suppresses its own live region on Settings to avoid doubles.
  React.useEffect(() => {
    if (!skipBaselineReadyRef.current) {
      if (entries.length === 0) return;
      skipBaselineReadyRef.current = true;
      previousSkippedRef.current = skippedSignature;
      return;
    }
    const previous = previousSkippedRef.current;
    previousSkippedRef.current = skippedSignature;
    if (previous === null || previous === skippedSignature) return;
    const previousLabels = previous === "" ? [] : previous.split("\u0000");
    const added = batchSkippedLabels.filter((label) => !previousLabels.includes(label));
    const cleared = previousLabels.filter((label) => !batchSkippedLabels.includes(label));
    const parts: string[] = [];
    if (added.length > 0) parts.push(`Skipped copies: ${added.join(", ")}.`);
    if (cleared.length > 0) parts.push(`Skip cleared for ${cleared.join(", ")}.`);
    if (parts.length > 0) setSkipLive(parts.join(" "));
  }, [batchSkippedLabels, entries.length, skippedSignature]);

  // The preview uses the same preflight helper as every batch action.
  let batchPreview: KeptUndoBatchPreflightResult | null = null;
  if (batchPreviewOpen && app && entries.length > 0) {
    batchPreview = checkBatch(batchEntries);
  }

  return (
    <section
      id="settings-recovery"
      aria-labelledby="settings-recovery-title"
      className="mt-7 scroll-mt-24 rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-6"
    >
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">Recovery</p>
      <h2
        id="settings-recovery-title"
        className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink"
      >
        Kept Undo copies.
      </h2>
      <p
        data-kept-undo-batch-live
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {batchLive}
      </p>
      <p
        data-kept-undo-recovery-skip-live
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {skipLive}
      </p>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
        Every active Undo copy is kept for 24 hours. Preview shows what an Undo will restore without
        changing anything. Preview batch shows the combined result, lists each copy with its own
        Preview and Undo buttons, and holds Undo all or Continue. Every batch action checks each
        copy again before writing; a copy that cannot restore is dropped with the reason, and ready
        copies still run. Undo puts it back. Clear removes the copy right away. Undo all runs the
        list from newest to oldest. Continue checks the remaining copies the same way.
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
              onClick={() => {
                if (batchPreviewOpen) clearBatchDropped();
                setBatchPreviewOpen((open) => !open);
              }}
              aria-expanded={batchPreviewOpen}
              data-kept-undo-batch-preview-toggle
              className="h-11 shrink-0 px-3 text-xs"
            >
              {batchPreviewOpen ? "Hide preview" : "Preview batch"}
            </Button>
            {!batchPreviewOpen ? (
              canContinue ? (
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
              ) : null
            ) : null}
          </div>
        </div>
      ) : null}
      {batchPreviewOpen && batchPreview ? (
        <div className="mt-3 space-y-2" data-kept-undo-batch-preview>
          {batchSkippedLabels.length > 0 ? (
            <p
              data-kept-undo-batch-skipped
              className="rounded-2xl border border-line/70 bg-canvas/40 px-3 py-2 text-[11px] font-semibold leading-relaxed text-muted"
            >
              Skipped copies:{" "}
              <span className="text-ink">{batchSkippedLabels.join(", ")}</span>.
            </p>
          ) : null}
          <RestorePreview
            preview={batchPreview.preview}
            titleId="kept-undo-batch-preview-title"
            note={batchPreviewNote(
              canContinue,
              batchEntries.length > 0,
              batchPreview.restoredCount > 0,
            )}
            emptyText={
              batchEntries.length === 0
                ? "No copies to restore in this batch."
                : batchPreview.restoredCount === 0 && batchPreview.dropped.length > 0
                  ? "No copies can restore. They are dropped with the reason."
                  : "No changes. The copies match what is already here."
            }
          />
          <div
            data-kept-undo-batch-rows
            className="rounded-2xl border border-line/70 bg-canvas/40 px-3 py-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-ink">Active copies</h3>
              <span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-bold text-muted">
                {entries.length} {entries.length === 1 ? "copy" : "copies"}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              {batchEntries.length} {batchEntries.length === 1 ? "copy" : "copies"} in this
              batch. Undo or preview one copy on its own. Skipped copies stay out of the batch
              actions.
            </p>
            <ul className="mt-2 space-y-1.5" aria-label="Active copies in Recovery">
              {entries.map((entry) => (
                <BatchCopyRow
                  key={entry.id}
                  entry={entry}
                  nowMs={nowMs}
                  skipped={batchSkippedCopyKeys.has(skippedUndoAllCopyKey(entry))}
                  onUndoDone={handleUndoDone}
                />
              ))}
            </ul>
          </div>
          {batchDropped.length === 0 && batchPreview.dropped.length > 0 ? (
            <div
              data-kept-undo-batch-will-drop
              className="rounded-2xl border border-warn/30 bg-warn/[0.06] px-3 py-2 text-[11px] leading-relaxed text-muted"
            >
              <p className="font-bold uppercase tracking-[0.12em] text-ink">
                Will drop before writing
              </p>
              <ul className="mt-1 space-y-0.5">
                {batchPreview.dropped.map((copy, index) => (
                  <li key={`${copy.label}-${index}`}>
                    <span className="font-semibold text-ink">{copy.label}</span>:{" "}
                    {copy.description}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {batchEntries.length > 0 ? (
            <div
              data-kept-undo-batch-actions
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/70 bg-canvas/40 px-3 py-2.5"
            >
              <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-faint">
                Checks each copy again before writing. A copy that cannot restore is dropped with
                the reason.
              </p>
              {canContinue ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!app}
                  onClick={handleContinue}
                  data-kept-undo-preview-continue
                  className="h-11 shrink-0 px-4 text-xs"
                >
                  Continue
                </Button>
              ) : eligibleEntries.length > 0 ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!app}
                  onClick={handleUndoAll}
                  data-kept-undo-preview-undo-all
                  className="h-11 shrink-0 px-4 text-xs"
                >
                  Undo all
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {batchDropped.length > 0 ? (
        <div
          data-kept-undo-batch-dropped
          className="mt-3 rounded-2xl border border-warn/30 bg-warn/[0.06] px-3 py-2 text-[11px] leading-relaxed text-muted"
        >
          <p className="font-bold uppercase tracking-[0.12em] text-ink">Dropped before writing</p>
          <ul className="mt-1 space-y-0.5">
            {batchDropped.map((copy, index) => (
              <li key={`${copy.label}-${index}`}>
                <span className="font-semibold text-ink">{copy.label}</span>: {copy.description}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {undoAllMessage ? (
        <p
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
