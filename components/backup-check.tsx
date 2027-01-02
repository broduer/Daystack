"use client";

import { Button } from "@/components/ui/button";
import { useStoredValue } from "@/components/use-stored-value";
import { BACKUP_CHECK_STORAGE_KEY, isBackupCheckDue, parseBackupCheck, type BackupCheckResult } from "@/lib/backup-check";
import { formatShortDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

const RESULT_TEXT: Record<BackupCheckResult, string> = {
  good: "This backup can be restored",
  partial: "This backup cannot be restored in full",
  bad: "This backup cannot be restored",
};

/** Opens the newest file in the folder once a month and says if a restore would work. */
export function BackupCheck({ disabled, onCheck }: { disabled: boolean; onCheck: () => void }) {
  const record = useStoredValue(BACKUP_CHECK_STORAGE_KEY, parseBackupCheck);
  const now = new Date();
  const due = isBackupCheckDue(record, now);
  const trouble = record !== null && record.result !== "good";
  const future = record !== null && Date.parse(record.checkedAt) > now.getTime();
  return (
    <div role="group" aria-label="Backup check" className={cn("mt-3 border-t border-line/60 pt-3")}>
      <p className="text-xs font-bold text-ink">Monthly check</p>
      {record ? (
        <div role="status" aria-label="Backup check result" className="mt-1 text-[11px] leading-relaxed text-muted">
          <p className={cn("font-semibold", trouble ? "text-warn" : "text-accent")}>{RESULT_TEXT[record.result]}</p>
          <p className="break-words">{record.holds}</p>
          <p className="break-words">{record.file}. Checked {formatShortDate(new Date(record.checkedAt))}.{trouble ? " Press Save now to make a new backup, then check again." : ""}</p>
        </div>
      ) : null}
      {due && !trouble ? (
        <p className="mt-1 text-[11px] leading-relaxed text-muted">{record ? (future ? "The last check date is later than this device's clock. Check again." : "The last check was over a month ago.") : "See if your newest backup can really be restored. It changes nothing."}</p>
      ) : null}
      <Button type="button" variant={due ? "secondary" : "outline"} size="sm" disabled={disabled} onClick={onCheck} className="mt-2 h-11 w-full px-3 text-xs">
        Check newest backup
      </Button>
    </div>
  );
}
