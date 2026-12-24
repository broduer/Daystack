"use client";

import * as React from "react";
import { Download, Upload } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { BACKUP_MAX_BYTES, backupFilename, parseBackup } from "@/lib/storage";

interface PendingRestore {
  raw: string;
  count: number;
  name: string;
  focusCount: number | null;
  searchCount: number | null;
  historyCount: number | null;
  reminderCount: number | null;
  restockCount: number | null;
  shoppingCount: number | null;
}

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

function pendingSummary(pending: PendingRestore): string {
  const extras: string[] = [];
  if (pending.focusCount !== null) {
    extras.push(`${pending.focusCount} focus ${pending.focusCount === 1 ? "session" : "sessions"}`);
  }
  if (pending.searchCount !== null) {
    extras.push(`${pending.searchCount} saved ${pending.searchCount === 1 ? "search" : "searches"}`);
  }
  if (pending.historyCount !== null) {
    extras.push(`${pending.historyCount} item history ${pending.historyCount === 1 ? "entry" : "entries"}`);
  }
  if (pending.reminderCount !== null) {
    extras.push(`${pending.reminderCount} reminder history ${pending.reminderCount === 1 ? "entry" : "entries"}`);
  }
  if (pending.restockCount !== null) {
    extras.push(`${pending.restockCount} restock ${pending.restockCount === 1 ? "card" : "cards"}`);
  }
  if (pending.shoppingCount !== null) {
    extras.push(`${pending.shoppingCount} shopping ${pending.shoppingCount === 1 ? "mark" : "marks"}`);
  }
  return extras.length > 0
    ? `${cardCount(pending.count)}, ${joinAnd(extras)}`
    : cardCount(pending.count);
}

function restoreExtrasText(pending: PendingRestore): { restored: string[]; kept: string[] } {
  const restored: string[] = [];
  const kept: string[] = [];
  if (pending.focusCount !== null) restored.push("focus history");
  else kept.push("focus history");
  if (pending.searchCount !== null) restored.push("saved searches");
  else kept.push("saved searches");
  if (pending.historyCount !== null) restored.push("item history");
  else kept.push("item history");
  if (pending.reminderCount !== null) restored.push("reminder history");
  else kept.push("reminder history");
  if (pending.restockCount !== null) restored.push("restock cards");
  else kept.push("restock cards");
  if (pending.shoppingCount !== null) restored.push("shopping marks");
  else kept.push("shopping marks");
  return { restored, kept };
}

function cardCount(count: number): string {
  return count === 1 ? "1 card" : `${count} cards`;
}

/**
 * Local-only backup and restore. Export downloads a JSON file. Restore checks
 * the file with the storage schema and asks before replacing local data.
 */
export function BackupControls({ variant = "card" }: { variant?: "card" | "compact" }) {
  const { items, hydrated, exportBackup, importBackup } = useApp();
  const { toast } = useToast();
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [pending, setPending] = React.useState<PendingRestore | null>(null);

  const handleExport = () => {
    if (!hydrated) return;
    const filename = backupFilename();
    const blob = new Blob([exportBackup()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast({
      title: "Backup downloaded",
      description: `${cardCount(items.length)} saved to ${filename}.`,
      tone: "success",
    });
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset the input so the same file can be picked again after an edit.
    event.target.value = "";
    if (!file) return;

    if (file.size > BACKUP_MAX_BYTES) {
      toast({
        title: "That backup is too large",
        description: "Choose a Daystack backup file up to 5 MB.",
        tone: "danger",
      });
      return;
    }

    let raw = "";
    try {
      raw = await file.text();
    } catch {
      toast({
        title: "Could not read that file",
        description: "Choose a Daystack backup JSON file made with Export backup.",
        tone: "danger",
      });
      return;
    }

    const parsed = parseBackup(raw, new Date());
    if (!parsed) {
      toast({
        title: "Could not restore that file",
        description: "Choose a Daystack backup JSON file made with Export backup.",
        tone: "danger",
      });
      return;
    }

    setPending({
      raw,
      count: parsed.items.length,
      name: file.name,
      focusCount: parsed.focusHistory === null ? null : parsed.focusHistory.length,
      searchCount: parsed.savedSearches === null ? null : parsed.savedSearches.length,
      historyCount: parsed.itemHistory === null ? null : parsed.itemHistory.length,
      reminderCount: parsed.reminderHistory === null ? null : parsed.reminderHistory.length,
      restockCount: parsed.restockState === null ? null : parsed.restockState.purchases.length,
      shoppingCount: parsed.shoppingState === null ? null : Object.keys(parsed.shoppingState.rows).length,
    });
  };

  const confirmRestore = () => {
    if (!pending) return;
    const restoring = pending;
    const count = importBackup(restoring.raw);
    setPending(null);
    if (count === null) {
      toast({
        title: "Could not restore that backup",
        description: "The file did not match the Daystack schema. Nothing was changed.",
        tone: "danger",
      });
      return;
    }
    const extras = restoreExtrasText(restoring);
    const keptText =
      extras.kept.length > 0
        ? ` This file has no ${joinAnd(extras.kept)}, so the local ${extras.kept.length === 1 ? "copy stays" : "copies stay"} as ${extras.kept.length === 1 ? "it is" : "they are"}.`
        : "";
    toast({
      title: "Backup restored",
      description: `${cardCount(count)} ${count === 1 ? "is" : "are"} back on this device.${extras.restored.length > 0 ? ` ${joinAnd(extras.restored).replace(/^./, (letter) => letter.toUpperCase())} restored too.` : ""}${keptText}`,
      tone: "success",
    });
  };

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".json,application/json"
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(event) => void handleFileChange(event)}
    />
  );

  const pendingExtras = pending ? restoreExtrasText(pending) : null;
  const restoreDialog = (
    <Modal
      open={pending !== null}
      onClose={() => setPending(null)}
      title="Restore this backup?"
      description={
        pending && pendingExtras
          ? `${pending.name} has ${pendingSummary(pending)}. Restoring replaces the cards and Sunday Reset checklist on this device${pendingExtras.restored.length > 0 ? `, and restores ${joinAnd(pendingExtras.restored)}` : ""}.${pendingExtras.kept.length > 0 ? ` This file has no ${joinAnd(pendingExtras.kept)}, so the local ${pendingExtras.kept.length === 1 ? "copy stays" : "copies stay"} as ${pendingExtras.kept.length === 1 ? "it is" : "they are"}.` : ""} This cannot be undone.`
          : ""
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => setPending(null)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={confirmRestore}>
            Restore backup
          </Button>
        </>
      }
    />
  );

  if (variant === "compact") {
    return (
      <>
        {fileInput}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={!hydrated}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-2/60 px-2.5 text-[11.5px] font-semibold text-muted transition hover:border-line-strong hover:bg-surface-2 hover:text-ink disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
            Export
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!hydrated}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-2/60 px-2.5 text-[11.5px] font-semibold text-muted transition hover:border-line-strong hover:bg-surface-2 hover:text-ink disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" strokeWidth={1.9} />
            Restore
          </button>
        </div>
        {restoreDialog}
      </>
    );
  }

  return (
    <>
      {fileInput}
      <section aria-labelledby="backup-title" className="rounded-3xl border border-line bg-surface/60 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 id="backup-title" className="text-[11px] font-bold uppercase tracking-[0.17em] text-faint">
            Backup
          </h2>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-faint" aria-hidden="true" />
            On this device
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-faint">
          Saved only in this browser. The backup holds cards, the Sunday Reset checklist, focus history, saved
          searches, item history, reminder history, restock cards, and shopping marks. Download a JSON copy to
          keep your stack safe or move it later.
        </p>
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExport}
            disabled={!hydrated}
            className="h-11 px-3 text-[12.5px]"
          >
            <Download className="h-4 w-4" strokeWidth={2} />
            Export backup
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={!hydrated}
            className="h-11 px-3 text-[12.5px]"
          >
            <Upload className="h-4 w-4" strokeWidth={2} />
            Restore
          </Button>
        </div>
      </section>
      {restoreDialog}
    </>
  );
}
