"use client";

import type { BackupPreviewLocal } from "@/lib/backup-preview";
import { planRecoveredSection, recoveredSectionLabel, type RecoveredBackup, type RecoveredSectionId } from "@/lib/broken-backup";
import { cn } from "@/lib/utils";

/** Each readable section of a broken backup, with a choice to use it or leave it out. */
export function RecoveredSections({
  recovered,
  chosen,
  local,
  onChoose,
}: {
  recovered: RecoveredBackup;
  chosen: ReadonlySet<RecoveredSectionId>;
  local: BackupPreviewLocal;
  onChoose: (id: RecoveredSectionId, use: boolean) => void;
}) {
  const names = (ids: RecoveredSectionId[]) => ids.map(recoveredSectionLabel).join(", ");
  return (
    <div className="space-y-2" role="group" aria-label="Sections found in this file">
      {recovered.sections.map((section) => {
        const { changes, text, replaces } = planRecoveredSection(section, local);
        const label = recoveredSectionLabel(section.id);
        const use = chosen.has(section.id);
        return (
          <div key={section.id} className="rounded-2xl border border-line bg-canvas/30 px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1 basis-40">
                <p className="text-xs font-bold text-ink">{label}</p>
                <p className={cn("mt-0.5 text-[11px] font-semibold", replaces ? "text-warn" : "text-muted")}>{text}</p>
              </div>
              {changes > 0 ? (
                <div role="group" aria-label={`${label} choice`} className="inline-flex shrink-0 rounded-full border border-line bg-canvas/50 p-0.5">
                  {[true, false].map((option) => (
                    <button
                      key={String(option)}
                      type="button"
                      aria-pressed={use === option}
                      onClick={() => onChoose(section.id, option)}
                      className={cn(
                        "inline-flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-[11px] font-bold transition-colors",
                        use === option ? "bg-accent text-accent-ink" : "text-muted hover:bg-white/[0.05] hover:text-ink",
                      )}
                    >
                      {option ? (section.kind === "rows" || !replaces ? "Add" : "Replace") : "Leave out"}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
      {recovered.unreadable.length > 0 ? (
        <p className="px-1 text-[11px] leading-relaxed text-warn">Could not be read: {names(recovered.unreadable)}.</p>
      ) : null}
      {recovered.absent.length > 0 ? (
        <p className="px-1 text-[11px] leading-relaxed text-muted">Not in this file: {names(recovered.absent)}.</p>
      ) : null}
    </div>
  );
}
