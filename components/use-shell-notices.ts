"use client";

import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { useBackupFolder, useBackupFolderActions } from "@/components/use-backup-folder";
import { useDailyCopy } from "@/components/use-daily-copy";
import { useStorageUsage } from "@/components/use-storage-usage";
import { storagePercent, type StorageLevel } from "@/lib/storage-usage";

const NOTICE_MS = 9000;
const LEVEL_ORDER: readonly StorageLevel[] = ["ok", "low", "critical", "full"];

/** Messages about the safety of saved data, each shown once after the app opens. */
export function useShellNotices(openScreen: (href: string) => void): void {
  const { toast } = useToast();
  const held = Boolean(useDailyCopy()?.held);
  const folderProblem = useBackupFolder().folder?.problem ?? null;
  const { saveNow } = useBackupFolderActions();
  const usage = useStorageUsage();
  const level = usage?.level ?? "ok";
  const ratio = usage?.ratio ?? 0;
  const shown = React.useRef(new Set<string>());
  const warnedLevel = React.useRef<StorageLevel>("ok");
  const saveNowRef = React.useRef(saveNow);

  React.useEffect(() => {
    saveNowRef.current = saveNow;
  }, [saveNow]);

  React.useEffect(() => {
    if (!held || shown.current.has("held")) return;
    shown.current.add("held");
    toast({
      title: "A daily copy of your data is ready",
      description: "Your saved cards could not be found when the app opened. Review the copy under Backup on the Week screen.",
      duration: NOTICE_MS,
      action: { label: "Open Week", onClick: () => openScreen("/week") },
    });
  }, [held, toast, openScreen]);

  React.useEffect(() => {
    // After a refusal the Backup card keeps the note, but the app does not ask again by itself.
    if (!folderProblem || folderProblem === "refused" || shown.current.has("folder")) return;
    shown.current.add("folder");
    toast(
      folderProblem === "permission"
        ? {
            title: "Allow your backup folder",
            description: "The browser needs your permission again before today’s backup file can be saved.",
            duration: NOTICE_MS,
            action: { label: "Allow", onClick: () => void saveNowRef.current() },
          }
        : {
            title: "Today’s backup file was not saved",
            description: "Check Backup folder under Backup on the Week screen.",
            tone: "danger",
            duration: NOTICE_MS,
            action: { label: "Open Week", onClick: () => openScreen("/week") },
          },
    );
  }, [folderProblem, toast, openScreen]);

  React.useEffect(() => {
    const before = warnedLevel.current;
    if (LEVEL_ORDER.indexOf(level) <= LEVEL_ORDER.indexOf(before)) {
      if (level === "ok") warnedLevel.current = "ok";
      return;
    }
    warnedLevel.current = level;
    // A failed save already shows its own message.
    if (level === "full") return;
    toast({
      title: level === "critical" ? "Storage space is almost gone" : "Storage space is getting low",
      description: `Daystack uses ${storagePercent(ratio)} of the space this browser is likely to allow.`,
      tone: level === "critical" ? "danger" : "default",
      duration: NOTICE_MS,
      action: { label: "Open Settings", onClick: () => openScreen("/settings") },
    });
  }, [level, ratio, toast, openScreen]);
}
