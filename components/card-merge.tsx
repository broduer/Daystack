"use client";

import { GitMerge, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { formatShortDate } from "@/lib/dates";
import { quantityLabel } from "@/lib/pantry";
import { REPEAT_LABELS } from "@/lib/types";
import type {
  CardMergeDuplicateGroup,
  CardMergePreviewOk,
} from "@/lib/card-merge";

function unitLabel(unit: string | null): string {
  const trimmed = unit?.trim();
  return trimmed ? trimmed : "No unit";
}

function dateLine(dueAt: string | null, expiresAt: string | null): string {
  const parts: string[] = [];
  if (dueAt) parts.push(`Due ${formatShortDate(dueAt)}`);
  if (expiresAt) parts.push(`Use by ${formatShortDate(expiresAt)}`);
  return parts.length > 0 ? parts.join(" · ") : "No date";
}

/** Lists same-title, same-type, same-unit active card groups and offers a preview. */
export function CardDuplicateTidy({
  groups,
  onPreview,
}: {
  groups: readonly CardMergeDuplicateGroup[];
  onPreview: (preview: CardMergePreviewOk) => void;
}) {
  if (groups.length === 0) return null;
  return (
    <section
      aria-labelledby="card-tidy-title"
      className="mb-6 rounded-2xl border border-accent/20 bg-accent/[0.045] p-3.5"
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
          <Sparkles className="h-4 w-4" strokeWidth={1.9} />
        </span>
        <div className="min-w-0">
          <h3 id="card-tidy-title" className="text-xs font-bold text-ink">
            Tidy duplicate cards
          </h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Cards with the same title, type, and unit can become one card. Preview shows the cards, repeat, and
            history before anything changes.
          </p>
        </div>
      </div>
      <div className="mt-3 space-y-2">
        {groups.map((group) => (
          <div
            key={group.key}
            role="group"
            aria-label={`Duplicate card group ${group.title}`}
            className="rounded-xl border border-line bg-canvas/45 p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">
                  {group.rows.length} cards named “{group.title}”
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                  {group.category} · {unitLabel(group.unit)} ·{" "}
                  {group.rows
                    .map((row) => dateLine(row.dueAt ?? null, row.expiresAt ?? null))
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
                {group.reason ?? "These cards cannot be merged."}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Read-only preview of the cards, repeat, and history, then one merge button. */
export function MergeCardsDialog({
  preview,
  error,
  onClose,
  onConfirm,
}: {
  preview: CardMergePreviewOk;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const count = preview.count;
  const cards = count === 1 ? "card" : "cards";
  return (
    <Modal
      open
      onClose={onClose}
      title="Preview card merge"
      description="Review the cards and the result before anything changes. Cards with different types or units are never merged."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={onConfirm}
            aria-label={`Merge ${count} ${cards}`}
          >
            <GitMerge className="h-4 w-4" strokeWidth={2} />
            Merge {count} {cards}
          </Button>
        </>
      }
    >
      <section aria-label="Cards to combine">
        <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
          Cards to combine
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
                      Kept card
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-[11px] text-muted">
                  {row.category} · {unitLabel(row.unit)} · {dateLine(row.dueAt, row.expiresAt)}
                  {row.repeatCycle !== "none" ? ` · ${REPEAT_LABELS[row.repeatCycle]}` : ""}
                </span>
              </span>
              {preview.isFood ? (
                <span className="shrink-0 text-xs font-bold tabular-nums text-ink">
                  {quantityLabel({ quantity: row.quantity, unit: row.unit })}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-label="Merge result"
        className="mt-4 rounded-2xl border border-accent/25 bg-accent/[0.07] p-3.5"
      >
        <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">Result</h3>
        <p className="mt-2 text-sm font-semibold text-ink">
          One card: “{preview.title}”
        </p>
        <dl className="mt-2 space-y-1.5 text-xs text-muted">
          <div className="flex flex-wrap justify-between gap-2">
            <dt>Type and unit</dt>
            <dd className="font-semibold text-ink">
              {preview.category} · {unitLabel(preview.unit)}
            </dd>
          </div>
          {preview.isFood ? (
            <div className="flex flex-wrap justify-between gap-2">
              <dt>Resulting stock</dt>
              <dd className="font-bold text-ink" aria-label="Resulting stock">
                {quantityLabel({ quantity: preview.quantityAfter, unit: preview.unit })}
              </dd>
            </div>
          ) : null}
          <div className="flex flex-wrap justify-between gap-2">
            <dt>Earliest due</dt>
            <dd className="font-semibold text-ink">
              {preview.dueAfter ? formatShortDate(preview.dueAfter) : "No due date"}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt>Earliest expiry</dt>
            <dd className="font-semibold text-ink">
              {preview.expiresAfter ? formatShortDate(preview.expiresAfter) : "No expiry date"}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt>Repeat</dt>
            <dd className="font-semibold text-ink">
              {REPEAT_LABELS[preview.repeatAfter]}
              {preview.repeatsFolded > 0 ? ` (${preview.repeatsFolded} folded)` : ""}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt>History rows folded</dt>
            <dd className="font-semibold text-ink">{preview.historyRowsToFold}</dd>
          </div>
          {preview.linkedStepsToRetarget > 0 ? (
            <div className="flex flex-wrap justify-between gap-2">
              <dt>First steps moved to kept card</dt>
              <dd className="font-semibold text-ink">{preview.linkedStepsToRetarget}</dd>
            </div>
          ) : null}
        </dl>
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          The first card stays and takes the earliest dates, repeat, and folded history. Undo splits the cards
          back as one counted copy for 24 hours.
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
