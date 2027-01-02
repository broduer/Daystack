"use client";

import * as React from "react";
import { FolderDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBackupFolder, useBackupFolderActions } from "@/components/use-backup-folder";
import type { BackupFolderProblem } from "@/lib/backup-folder";
import { formatShortDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

const PROBLEM_TEXT: Record<BackupFolderProblem, string> = {
  permission: "The browser wants you to allow this folder again. New files wait until you do.",
  refused: "Access to this folder was refused, so new files are not being saved. Allow access, or choose another folder.",
  missing: "This folder could not be found. Choose it again, or choose another one.",
  failed: "The last file could not be saved. Daystack tries again when you next open it.",
};

/** One automatic backup file a day in a folder outside the browser. */
export function BackupFolderPanel({ disabled }: { disabled: boolean }) {
  const { supported, folder } = useBackupFolder();
  const { choose, saveNow, disconnect } = useBackupFolderActions();
  const [busy, setBusy] = React.useState(false);

  const run = (work: () => Promise<void>) => {
    setBusy(true);
    void work().finally(() => setBusy(false));
  };

  if (supported === undefined) return null;
  const problem = folder?.problem ?? null;
  const needsAccess = problem === "permission" || problem === "refused";
  const off = disabled || busy;
  const buttonClass = "h-11 px-3 text-xs";
  return (
    <div
      role="group"
      aria-label="Backup folder"
      className={cn("mt-3.5 rounded-2xl border px-3.5 py-3", problem ? "border-warn/30 bg-warn/[0.07]" : "border-line/70 bg-canvas/30")}
    >
      <p className={cn("text-xs font-bold", problem ? "text-warn" : "text-ink")}>Backup folder</p>
      <p className="mt-1 break-words text-[11px] leading-relaxed text-muted">
        {!supported
          ? "This browser cannot save to a folder by itself. Use Export backup here, or open Daystack in Chrome or Edge."
          : !folder
            ? "Choose a folder, and Daystack saves one backup file there each day you open it. The files stay if you clear this browser."
            : `Saves one file a day to “${folder.handle.name}”. ${
                folder.lastSavedAt && folder.lastFile ? `Last file: ${folder.lastFile}, ${formatShortDate(new Date(folder.lastSavedAt))}. ` : "No file saved yet. "
              }Files are never deleted for you.`}
      </p>
      {problem ? <p role="status" className="mt-1.5 text-[11px] font-semibold leading-relaxed text-warn">{PROBLEM_TEXT[problem]}</p> : null}
      {supported ? (
        <div className={cn("mt-2 grid gap-2", folder && "grid-cols-2")}>
          {folder && problem !== "missing" ? (
            <Button type="button" variant="secondary" size="sm" disabled={off} onClick={() => run(saveNow)} className={buttonClass}>
              {needsAccess ? "Allow access" : "Save now"}
            </Button>
          ) : null}
          {!folder || problem ? (
            <Button type="button" variant={folder ? "outline" : "secondary"} size="sm" disabled={off} onClick={() => run(choose)} className={buttonClass}>
              <FolderDown className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              Choose folder
            </Button>
          ) : null}
          {folder ? (
            <Button type="button" variant="outline" size="sm" disabled={off} onClick={() => run(disconnect)} className={cn(buttonClass, problem && problem !== "missing" && "col-span-2")}>
              Stop folder backups
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
