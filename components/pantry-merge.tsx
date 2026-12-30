"use client";

import { GitMerge, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { formatShortDate } from "@/lib/dates";
import { quantityLabel } from "@/lib/pantry";
import type {
  PantryMergeDuplicateGroup,
  PantryMergePreviewOk,
} from "@/lib/pantry-merge";

function expiryLine(expiresAt: string | null): string {
  return expiresAt ? `Use by ${formatShortDate(expiresAt)}` : "No expiry date";
}

/** Lists same-name active Food groups and offers a preview before any merge. */
export function PantryDuplicateTidy({
  groups,
  onPreview,
}: {
  groups: readonly PantryMergeDuplicateGroup[];
  onPreview: (preview: PantryMergePreviewOk) => void;
}) {
  if (groups.length === 0) return null;
  return (
    <section
      aria-labelledby="pantry-tidy-title"
      className="mb-4 rounded-2xl border border-accent/20 bg-accent/[0.045] p-3"
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
          <Sparkles className="h-4 w-4" strokeWidth={1.9} />
        </span>
        <div className="min-w-0">
          <h3 id="pantry-tidy-title" className="text-xs font-bold text-ink">
            Tidy duplicate rows
          </h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Same-name rows with the same unit can become one row. Preview shows the rows and new stock before
            anything changes.
          </p>
        </div>
      </div>
      <div className="mt-3 space-y-2">
        {groups.map((group) => (
          <div
            key={group.key}
            role="group"
            aria-label={`Duplicate group ${group.title}`}
            className="rounded-xl border border-line bg-canvas/45 p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">
                  {group.rows.length} rows named “{group.title}”
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                  {group.rows
                    .map(
                      (row) =>
                        `${quantityLabel(row)} · ${row.expiresAt ? formatShortDate(row.expiresAt) : "no expiry"}`,
                    )
                    .join(" | ")}
                </p>
              </div>
              {group.mergeable && group.preview ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onPreview(group.preview!)}
                  aria-label={`Preview merge for ${group.title}`}
                  className="h-11 shrink-0 border-accent/25 bg-accent/[0.09] px-3 text-xs text-accent hover:border-accent/40"
                >
                  <GitMerge className="h-3.5 w-3.5" strokeWidth={2} />
                  Preview merge
                </Button>
              ) : null}
            </div>
            {!group.mergeable ? (
              <p role="note" className="mt-2 text-[11px] font-semibold leading-relaxed text-warn">
                {group.reason ?? "These rows cannot be merged."}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Read-only preview of the exact rows and result, then a single merge button. */
export function MergePantryDialog({
  preview,
  error,
  onClose,
  onConfirm,
}: {
  preview: PantryMergePreviewOk;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const items = preview.count === 1 ? "item" : "items";
  return (
    <Modal
      open
      onClose={onClose}
      title="Preview Pantry merge"
      description="Review the rows and the result before anything changes."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={onConfirm}
            aria-label={`Merge ${preview.count} ${items}`}
          >
            <GitMerge className="h-4 w-4" strokeWidth={2} />
            Merge {preview.count} {items}
          </Button>
        </>
      }
    >
      <section aria-label="Rows to combine">
        <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
          Rows to combine
        </h3>
        <ul className="mt-2 space-y-2">
          {preview.rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-line bg-canvas/45 px-3 py-2.5"
            >
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-ink">
                  {row.title}
                  {row.kept ? (
                    <span className="ml-2 rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-bold text-accent">
                      Kept row
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-[11px] text-muted">
                  {expiryLine(row.expiresAt)}
                </span>
              </span>
              <span className="shrink-0 text-xs font-bold tabular-nums text-ink">
                {quantityLabel({ quantity: row.quantity, unit: row.unit })}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-label="Merge result"
        className="mt-4 rounded-2xl border border-accent/25 bg-accent/[0.07] p-3.5"
      >
        <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
          Result
        </h3>
        <p className="mt-2 text-sm font-semibold text-ink">
          One row: “{preview.title}”
        </p>
        <dl className="mt-2 space-y-1.5 text-xs text-muted">
          <div className="flex flex-wrap justify-between gap-2">
            <dt>Resulting stock</dt>
            <dd className="font-bold text-ink" aria-label="Resulting stock">
              {quantityLabel({ quantity: preview.quantityAfter, unit: preview.unit })}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt>Earliest expiry</dt>
            <dd className="font-semibold text-ink">
              {preview.expiresAfter ? formatShortDate(preview.expiresAfter) : "No expiry date"}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt>History rows folded</dt>
            <dd className="font-semibold text-ink">{preview.historyRowsToFold}</dd>
          </div>
        </dl>
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          The first row stays and takes the combined stock and earliest expiry. History from the other rows moves
          to it. Undo splits the rows back as one counted copy for 24 hours.
        </p>
      </section>

      {error ? (
        <p role="alert" className="mt-3 text-[11px] font-semibold leading-relaxed text-danger">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
