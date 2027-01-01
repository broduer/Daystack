"use client";

import * as React from "react";
import { Archive, Copy, Printer, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WeekDigestComparison } from "@/components/week-digest-comparison";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { copyTextToClipboard } from "@/lib/clipboard";
import { formatShortDate, parseIso } from "@/lib/dates";
import {
  formatWeekDigestText,
  weekDigestCookedText,
  WEEK_DIGEST_COOKED_LIMIT,
  WEEK_DIGEST_HISTORY_LIMIT,
  WEEK_DIGEST_EMPTY_TEXT,
  type WeekDigestPlan,
  type WeekDigest,
  type WeekDigestEntry,
} from "@/lib/week-digest";
import {
  WEEK_DIGEST_ARCHIVE_LIMIT,
  type WeekDigestArchive,
  type WeekDigestArchiveEntry,
} from "@/lib/week-digest-archive";

function DigestList({
  title,
  entries,
  emptyText,
}: {
  title: string;
  entries: readonly WeekDigestEntry[];
  emptyText: string;
}) {
  return (
    <section className="mt-4">
      <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
        {title} ({entries.length})
      </h3>
      {entries.length === 0 ? (
        <p className="mt-1.5 text-xs leading-relaxed text-faint">{emptyText}</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className="flex items-start justify-between gap-3 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2"
            >
              <span className="min-w-0 flex-1 break-words text-sm font-semibold text-ink">
                {entry.title}
              </span>
              <span className="shrink-0 text-right text-[11px] font-semibold text-muted">
                {entry.detail}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PrintDigestList({
  title,
  entries,
  emptyText,
}: {
  title: string;
  entries: readonly WeekDigestEntry[];
  emptyText: string;
}) {
  return (
    <div>
      <h2>
        {title} ({entries.length})
      </h2>
      {entries.length === 0 ? (
        <p>{emptyText}</p>
      ) : (
        <ul>
          {entries.map((entry) => (
            <li key={entry.id}>
              <span>{entry.title}</span>
              <span>{entry.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DigestPlan({ plan, print = false }: { plan: WeekDigestPlan; print?: boolean }) {
  const content = (
    <>
      {plan.days.length ? (
        <ul>
          {plan.days.map((day) => <li key={day.id}>{day.title}: {day.detail}</li>)}
        </ul>
      ) : <p>No food planned.</p>}
      <p>Missing ingredients: {plan.missingIngredients.length ? plan.missingIngredients.join(", ") : "None."}</p>
      <p>{weekDigestCookedText(plan)}</p>
      <p>{plan.cookedRowsThisWeek !== undefined ? WEEK_DIGEST_HISTORY_LIMIT : WEEK_DIGEST_COOKED_LIMIT}</p>
    </>
  );
  if (print) return <div><h2>Week plan (next 7 days)</h2>{content}</div>;
  return (
    <section className="mt-4 break-words text-xs leading-relaxed text-muted" aria-label="Week plan summary">
      <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">Week plan (next 7 days)</h3>
      <div className="mt-1.5 space-y-1">{content}</div>
    </section>
  );
}

function savedDateLabel(savedAt: string): string {
  const date = parseIso(savedAt);
  return date ? formatShortDate(date) : savedAt;
}

function archiveSummary(entry: WeekDigestArchiveEntry): string {
  const counts = entry.digest.counts;
  return `${counts.overdue} overdue · ${counts.dueThisWeek} due · ${counts.loopsClosed} ${
    counts.loopsClosed === 1 ? "loop" : "loops"
  } closed · ${entry.digest.savingsLabel} saved · ${counts.moveLog} ${
    counts.moveLog === 1 ? "move" : "moves"
  }`;
}

/**
 * Plain Week digest preview, print sheet, text copy, and on-device archive.
 * Built from local data only; it makes no network calls.
 */
export function WeekDigestDialog({
  open,
  digest,
  archive,
  now,
  onClose,
  onSaveDigest,
  onRemoveDigest,
  onRestoreArchive,
}: {
  open: boolean;
  digest: WeekDigest;
  archive: WeekDigestArchive;
  now: Date;
  onClose: () => void;
  onSaveDigest: (digest: WeekDigest, now: Date) => { replaced: boolean; count: number } | null;
  onRemoveDigest: (id: string) => boolean;
  onRestoreArchive: (archive: WeekDigestArchive, expected: WeekDigestArchive) => boolean;
}) {
  const { toast } = useToast();
  const [lastRemoved, setLastRemoved] = React.useState<{
    entry: WeekDigestArchiveEntry;
    previous: WeekDigestArchive;
    expected: WeekDigestArchive;
  } | null>(null);
  const [status, setStatus] = React.useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const statusRef = React.useRef<HTMLParagraphElement>(null);
  const focusUndoRef = React.useRef(false);
  const skipStatusFocusRef = React.useRef(false);

  React.useEffect(() => {
    if (!open) {
      setLastRemoved(null);
      setStatus(null);
      focusUndoRef.current = false;
      skipStatusFocusRef.current = false;
    }
  }, [open]);

  React.useEffect(() => {
    if (!status) return;
    if (skipStatusFocusRef.current) {
      skipStatusFocusRef.current = false;
      return;
    }
    statusRef.current?.focus({ preventScroll: true });
  }, [status]);

  const handlePrint = () => {
    if (typeof window.print === "function") window.print();
  };

  const handleCopy = async () => {
    const copied = await copyTextToClipboard(formatWeekDigestText(digest));
    if (copied) {
      const description = "The plain-text digest is on your clipboard.";
      setStatus({ tone: "success", text: `Digest copied. ${description}` });
      toast({
        title: "Digest copied",
        description,
        tone: "success",
      });
      return;
    }
    const description = "Your browser blocked clipboard access. Select the text in the preview and copy it manually.";
    setStatus({ tone: "danger", text: `Could not copy digest. ${description}` });
    toast({
      title: "Could not copy digest",
      description,
      tone: "danger",
    });
  };

  const handleSave = () => {
    const saved = onSaveDigest(digest, now);
    if (!saved) {
      const text = "Could not save digest. Browser storage is full or blocked. Nothing changed.";
      setStatus({ tone: "danger", text });
      toast({
        title: "Could not save digest",
        description: "Browser storage is full or blocked. Nothing changed.",
        tone: "danger",
      });
      return;
    }
    setLastRemoved(null);
    const description = saved.replaced
      ? "The saved digest for this week is updated."
      : `Saved on this device. The archive keeps up to ${WEEK_DIGEST_ARCHIVE_LIMIT} weekly digests.`;
    setStatus({
      tone: "success",
      text: saved.replaced ? `Digest updated. ${description}` : `Digest saved. ${description}`,
    });
    toast({
      title: saved.replaced ? "Digest updated" : "Digest saved",
      description,
      tone: "success",
    });
  };

  const handleRemove = (entry: WeekDigestArchiveEntry) => {
    const previous = archive;
    if (!onRemoveDigest(entry.id)) {
      const text = "Could not remove saved digest. Browser storage is full or blocked. Nothing changed.";
      setStatus({ tone: "danger", text });
      toast({
        title: "Could not remove saved digest",
        description: "Browser storage is full or blocked. Nothing changed.",
        tone: "danger",
      });
      return;
    }
    focusUndoRef.current = true;
    skipStatusFocusRef.current = true;
    setLastRemoved({ entry, previous, expected: { version: 1, entries: previous.entries.filter((saved) => saved.id !== entry.id) } });
    setStatus({
      tone: "success",
      text: `Saved digest for ${entry.digest.rangeLabel} removed. Use Undo under Saved digests to put it back.`,
    });
    toast({
      title: "Saved digest removed",
      description: `The saved digest for ${entry.digest.rangeLabel} is removed from this device.`,
      tone: "success",
    });
  };

  const handleUndoRemove = () => {
    if (!lastRemoved) return;
    const { entry, previous, expected } = lastRemoved;
    if (onRestoreArchive(previous, expected)) {
      setLastRemoved(null);
      setStatus({ tone: "success", text: `Saved digest for ${entry.digest.rangeLabel} restored.` });
      toast({
        title: "Saved digest restored",
        description: `The saved digest for ${entry.digest.rangeLabel} is back.`,
        tone: "success",
      });
      return;
    }
    const text = "Could not restore digest. The archive changed or browser storage is full or blocked. Nothing changed.";
    setStatus({ tone: "danger", text });
    toast({
      title: "Could not restore digest",
      description: "The archive changed or browser storage is full or blocked. Nothing changed.",
      tone: "danger",
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Week digest print sheet"
      description="Plain Week summary made on this device. Nothing is sent or fetched."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button type="button" variant="primary" onClick={handlePrint}>
            <Printer className="h-4 w-4" strokeWidth={2} />
            Print digest
          </Button>
        </>
      }
    >
      <div aria-label="Week digest preview">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-faint">
          {digest.rangeLabel} · Made {digest.madeLabel}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleCopy}
            className="h-11 px-3.5 text-xs"
          >
            <Copy className="h-3.5 w-3.5" strokeWidth={2} />
            Copy as text
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleSave}
            className="h-11 px-3.5 text-xs"
          >
            <Archive className="h-3.5 w-3.5" strokeWidth={2} />
            Save digest
          </Button>
        </div>
        {status ? (
          <p
            ref={statusRef}
            role={status.tone === "danger" ? "alert" : "status"}
            tabIndex={-1}
            data-week-digest-status={status.tone}
            className={`mt-3 break-words rounded-2xl border px-3 py-2 text-[11px] font-semibold leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              status.tone === "danger"
                ? "border-danger/30 bg-danger/10 text-danger"
                : "border-accent/25 bg-accent/[0.06] text-muted"
            }`}
          >
            {status.text}
          </p>
        ) : null}
        <DigestList
          title="Overdue"
          entries={digest.overdue}
          emptyText={WEEK_DIGEST_EMPTY_TEXT.overdue}
        />
        <DigestList
          title="Due this week"
          entries={digest.dueThisWeek}
          emptyText={WEEK_DIGEST_EMPTY_TEXT.dueThisWeek}
        />
        <DigestList
          title="Loops closed"
          entries={digest.loopsClosed}
          emptyText={WEEK_DIGEST_EMPTY_TEXT.loopsClosed}
        />
        <section className="mt-4">
          <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
            Food saved
          </h3>
          <p className="mt-1.5 text-sm font-semibold text-ink">
            {digest.savingsLabel} {WEEK_DIGEST_EMPTY_TEXT.savings}
          </p>
        </section>
        <DigestList
          title="Move log"
          entries={digest.moveLog}
          emptyText={WEEK_DIGEST_EMPTY_TEXT.moveLog}
        />
        {digest.weekPlan ? <DigestPlan plan={digest.weekPlan} /> : null}
      </div>

      <section
        aria-label="Saved week digests"
        data-week-digest-archive
        className="mt-5 border-t border-line/70 pt-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
            Saved digests
          </h3>
          <span className="text-[11px] font-semibold text-faint">
            {archive.entries.length} of {WEEK_DIGEST_ARCHIVE_LIMIT}
          </span>
        </div>
        {lastRemoved ? (
          <div
            data-week-digest-undo
            className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/25 bg-accent/[0.06] px-3 py-2"
          >
            <p className="min-w-0 flex-1 break-words text-[11px] font-semibold text-muted">
              Removed {lastRemoved.entry.digest.rangeLabel} from the archive.
            </p>
            <button
              type="button"
              ref={(node) => {
                if (node && focusUndoRef.current) {
                  focusUndoRef.current = false;
                  node.focus({ preventScroll: true });
                }
              }}
              onClick={handleUndoRemove}
              aria-label="Undo removing saved digest"
              className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-accent/25 bg-canvas/40 px-3 text-[11px] font-bold text-accent transition hover:bg-accent/10 active:scale-95"
            >
              Undo
            </button>
          </div>
        ) : null}
        {archive.entries.length === 0 ? (
          <p className="mt-1.5 text-xs leading-relaxed text-faint">
            No saved digests yet. Save this digest to compare weeks on this device.
          </p>
        ) : (
          <ul aria-label="Saved week digests" className="mt-2 space-y-2">
            {archive.entries.map((entry) => (
              <li
                key={entry.id}
                data-week-digest-archive-entry={entry.id}
                className="rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-xs font-bold text-ink">
                      {entry.digest.rangeLabel}
                      {entry.digest.rangeLabel === digest.rangeLabel ? (
                        <span className="ml-1.5 inline-block rounded-full border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-accent">
                          This week
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      Saved {savedDateLabel(entry.savedAt)} · Made {entry.digest.madeLabel}
                    </p>
                    <p className="mt-1 break-words text-[11px] font-semibold leading-relaxed text-muted">
                      {archiveSummary(entry)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemove(entry)}
                    aria-label={`Remove saved digest for ${entry.digest.rangeLabel}`}
                    className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-line bg-canvas/40 px-2.5 text-[11px] font-bold text-muted transition hover:border-danger/40 hover:text-danger active:scale-95"
                  >
                    <Trash2 className="h-3 w-3" strokeWidth={2} />
                    Remove
                  </button>
                </div>
                <WeekDigestComparison current={digest} saved={entry} />
                {entry.digest.weekPlan ? (
                  <details className="mt-1 text-muted">
                    <summary className="flex min-h-11 cursor-pointer items-center text-xs font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                      Saved week plan
                    </summary>
                    <DigestPlan plan={entry.digest.weekPlan} />
                  </details>
                ) : (
                  <p className="mt-2 text-xs leading-relaxed text-muted">Week plan was not included in this saved digest.</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-label="Printable week digest"
        data-print-week-digest
        data-print-sheet
        className="week-print-sheet"
      >
        <h1>Daystack week digest</h1>
        <p>
          {digest.rangeLabel} · Made {digest.madeLabel}
        </p>
        <PrintDigestList
          title="Overdue"
          entries={digest.overdue}
          emptyText={WEEK_DIGEST_EMPTY_TEXT.overdue}
        />
        <PrintDigestList
          title="Due this week"
          entries={digest.dueThisWeek}
          emptyText={WEEK_DIGEST_EMPTY_TEXT.dueThisWeek}
        />
        <PrintDigestList
          title="Loops closed"
          entries={digest.loopsClosed}
          emptyText={WEEK_DIGEST_EMPTY_TEXT.loopsClosed}
        />
        <div>
          <h2>Food saved</h2>
          <p>
            {digest.savingsLabel} {WEEK_DIGEST_EMPTY_TEXT.savings}
          </p>
        </div>
        <PrintDigestList
          title="Move log"
          entries={digest.moveLog}
          emptyText={WEEK_DIGEST_EMPTY_TEXT.moveLog}
        />
        {digest.weekPlan ? <DigestPlan plan={digest.weekPlan} print /> : null}
      </section>
    </Modal>
  );
}
