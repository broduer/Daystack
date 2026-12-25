"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { RestorePreview } from "@/components/restore-preview";
import { useOptionalApp } from "@/components/app-provider";
import { useOptionalToast } from "@/components/ui/toast";
import { useKeptUndoRecovery } from "@/components/use-kept-undo-recovery";
import { readLocalBackupState } from "@/lib/backup-restore";
import type { BackupPreviewLocal } from "@/lib/backup-preview";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import { keptUndoFailureDescription, keptUndoOutcomeToast } from "@/lib/kept-undo";
import {
  formatKeptUndoMadeAt,
  formatKeptUndoTimeLeft,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import {
  buildKeptUndoPreview,
  type KeptUndoPreviewResult,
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

function previewLocalState(
  app: NonNullable<ReturnType<typeof useOptionalApp>>,
): BackupPreviewLocal {
  const storage = getBrowserUndoStorage();
  const read = (key: string): string | null => {
    if (!storage) return null;
    return storage.getItem(key);
  };
  const sections = readLocalBackupState(read, {
    pantry: {
      itemHistory: app.itemHistory,
      restockState: app.restockState,
      shoppingState: app.shoppingState,
    },
    reminderHistory: app.reminderHistory,
    reviewMoveLog: app.reviewLog,
  });
  return {
    items: app.items,
    reset: app.reset,
    sections,
  };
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
  onClear,
  onUndoDone,
}: {
  entry: KeptUndoRecoveryEntry;
  nowMs: number;
  onClear: (id: KeptUndoRecoveryId) => void;
  onUndoDone?: () => void;
}) {
  const app = useOptionalApp();
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const togglePreview = React.useCallback(() => {
    setPreviewOpen((open) => !open);
  }, []);

  // Recompute while open so a replaced copy or changed local data never leaves
  // an old preview on screen beside a different Undo result.
  let previewResult: KeptUndoPreviewResult | null = null;
  if (previewOpen && app) {
    const storage = getBrowserUndoStorage();
    const readRaw = (key: string): string | null => {
      if (!storage) throw new Error("Undo storage is unavailable.");
      return storage.getItem(key);
    };
    previewResult = buildKeptUndoPreview({
      id: entry.id,
      savedAt: entry.savedAt,
      fingerprint: entry.fingerprint,
      local: previewLocalState(app),
      readRaw,
    });
  }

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
      {previewOpen && previewResult ? (
        <div className="mt-2 w-full" data-kept-undo-preview>
          {previewResult.ok ? (
            <RestorePreview
              preview={previewResult.preview}
              titleId={`kept-undo-preview-${entry.id}`}
              note="Nothing is written until you press Undo. Only the changes shown here are restored."
              emptyText="No changes. This copy matches what is already here."
            />
          ) : (
            <div
              role="status"
              data-kept-undo-preview-error
              className="rounded-2xl border border-danger/30 bg-danger/[0.06] p-3.5"
            >
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink">
                Preview unavailable
              </p>
              <p className="mt-1 text-xs font-semibold text-muted">Cannot preview this copy.</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                {keptUndoFailureDescription(previewResult.reason, entry.copy)}
              </p>
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** Presentational Undo history list: newest copy first, made time, and time left. */
function KeptUndoRecoveryList({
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
            <KeptUndoRecoveryRow
              key={entry.id}
              entry={entry}
              nowMs={nowMs}
              onClear={onClear}
              onUndoDone={onUndoDone}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Settings Recovery card. It lists active copies newest first, follows storage
 * changes, updates the time left, previews each row without changing data,
 * saves skipped copies across reloads, and runs Undo all and Continue through
 * one orchestration hook.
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
    handleClear,
    handleUndoDone,
    handleUndoAll,
    handleContinue,
  } = useKeptUndoRecovery({ app, toastContext });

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
        changing anything. Undo puts it back. Clear removes the copy right away. Undo all runs the
        list from newest to oldest. If a copy cannot restore, Undo all stops and says why. Continue
        skips that copy and undoes the older usable copies.
      </p>
      {entries.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Undo history</h3>
            <p className="mt-0.5 text-[11px] text-faint">Newest copies first.</p>
          </div>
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
