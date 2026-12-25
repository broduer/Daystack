"use client";

import type { BackupPreviewGroup, BackupRestorePreview } from "@/lib/backup-preview";

const GROUP_LABELS: Record<BackupPreviewGroup["kind"], string> = {
  added: "Added",
  removed: "Removed",
  changed: "Changed",
};

function changeCount(count: number): string {
  return `${count} ${count === 1 ? "change" : "changes"}`;
}

/** Read-only list of adds, removes, and changes grouped by restore section. */
export function RestorePreview({
  preview,
  note = "Nothing is written until you press Restore backup. Kept sections and sections not in this file stay as they are.",
  emptyText = "No changes. The file matches what is already here.",
  titleId = "restore-preview-title",
}: {
  preview: BackupRestorePreview;
  note?: string;
  emptyText?: string;
  titleId?: string;
}) {
  const sections = preview.sections.filter((section) => section.total > 0);
  return (
    <section
      aria-labelledby={titleId}
      className="rounded-2xl border border-accent/25 bg-accent/[0.05] p-3.5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3
          id={titleId}
          className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink"
        >
          What will change
        </h3>
        <span className="text-[11px] font-semibold text-muted">{changeCount(preview.totals.total)}</span>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">
        {note}
      </p>
      {sections.length === 0 ? (
        <p className="mt-3 text-xs font-semibold text-muted">
          {emptyText}
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          {sections.map((section) => (
            <div
              key={section.id}
              aria-label={`${section.label} preview`}
              className="rounded-xl border border-line/70 bg-canvas/40 p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-ink">{section.label}</h4>
                <span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-bold text-muted">
                  {changeCount(section.total)}
                </span>
              </div>
              <div className="mt-2 space-y-2">
                {section.groups
                  .filter((group) => group.count > 0)
                  .map((group) => (
                    <div key={group.kind}>
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                        {GROUP_LABELS[group.kind]} ({group.count})
                      </p>
                      <ul className="mt-1 space-y-1">
                        {group.items.map((item) => (
                          <li key={item.id} className="text-[11px] leading-snug text-ink">
                            <span className="font-semibold">{item.label}</span>
                            {item.detail ? <span className="text-muted"> · {item.detail}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
