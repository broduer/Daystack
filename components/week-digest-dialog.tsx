"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { WeekDigest, WeekDigestEntry } from "@/lib/week-digest";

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

/**
 * Plain Week digest preview and print sheet. Built from local data only; it
 * makes no network calls.
 */
export function WeekDigestDialog({
  open,
  digest,
  onClose,
}: {
  open: boolean;
  digest: WeekDigest;
  onClose: () => void;
}) {
  const handlePrint = () => {
    if (typeof window.print === "function") window.print();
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
        <DigestList title="Overdue" entries={digest.overdue} emptyText="Nothing overdue." />
        <DigestList
          title="Due this week"
          entries={digest.dueThisWeek}
          emptyText="Nothing due in the rest of this week."
        />
        <DigestList
          title="Loops closed"
          entries={digest.loopsClosed}
          emptyText="No loops closed this week yet."
        />
        <section className="mt-4">
          <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
            Food saved
          </h3>
          <p className="mt-1.5 text-sm font-semibold text-ink">
            {digest.savingsLabel} estimated food saved from waste.
          </p>
        </section>
        <DigestList
          title="Move log"
          entries={digest.moveLog}
          emptyText="No Week moves recorded."
        />
      </div>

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
        <PrintDigestList title="Overdue" entries={digest.overdue} emptyText="Nothing overdue." />
        <PrintDigestList
          title="Due this week"
          entries={digest.dueThisWeek}
          emptyText="Nothing due in the rest of this week."
        />
        <PrintDigestList
          title="Loops closed"
          entries={digest.loopsClosed}
          emptyText="No loops closed this week yet."
        />
        <div>
          <h2>Food saved</h2>
          <p>{digest.savingsLabel} estimated food saved from waste.</p>
        </div>
        <PrintDigestList
          title="Move log"
          entries={digest.moveLog}
          emptyText="No Week moves recorded."
        />
      </section>
    </Modal>
  );
}
