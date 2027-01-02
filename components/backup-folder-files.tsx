"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useBackupFolderFiles } from "@/components/use-backup-folder";
import { DeviceNameField } from "@/components/device-name-field";
import { nameOtherDevice, useDeviceNames } from "@/components/use-device-names";
import { otherDeviceName, type DeviceNames } from "@/lib/device-names";
import { newestFromOtherDevices, type SavedBackupFile } from "@/lib/backup-folder-files";
import { fromDateInputValue } from "@/lib/dates";

const FIRST_ROWS = 7;

/** The name chosen here, else the one in the file, else an empty text. */
export function fileDeviceName(names: DeviceNames, file: SavedBackupFile): string {
  const saved = names.others.find((entry) => entry.id === file.device);
  // A name chosen here, even an empty one after removing it, wins over the name in the file.
  if (saved?.chosen) return saved.name;
  return file.deviceName || otherDeviceName(names, file.device);
}

export function fileDate(file: SavedBackupFile): string {
  const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(fromDateInputValue(file.day)!);
  return file.savedAt ? `${date}, ${new Date(file.savedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : date;
}

function fileDetail(file: SavedBackupFile, names: DeviceNames): string {
  const size = file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1024 / 1024).toFixed(1)} MB`;
  return [
    file.kind === "manual" ? "Made with Export backup" : file.mine ? "This device" : file.mine === false ? fileDeviceName(names, file) || "Another device" : "Daily file",
    size,
    file.locked ? "Password" : "",
    file.recognized ? "" : "May be damaged",
  ].filter(Boolean).join(" · ");
}

/** The saved files in the folder: open one, add from another device, or tidy old ones. */
export function BackupFolderFiles({
  disabled,
  run,
  onOpen,
  onAddFrom,
}: {
  disabled: boolean;
  run: (work: () => Promise<void>) => void;
  onOpen: (name: string, text: string) => void;
  /** Adds what this device does not have from another device's file. */
  onAddFrom: (file: SavedBackupFile, text: string) => void;
}) {
  const { show, list, open, planTidy, tidy } = useBackupFolderFiles();
  const names = useDeviceNames();
  const [files, setFiles] = React.useState<SavedBackupFile[] | null>(null);
  const [all, setAll] = React.useState(false);
  const [removing, setRemoving] = React.useState<SavedBackupFile[] | null>(null);
  const buttonClass = "h-11 px-3 text-xs";

  if (!files) {
    return (
      <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => run(async () => setFiles(await show()))} className={`${buttonClass} mt-2 w-full`}>
        Show saved files
      </Button>
    );
  }

  const openFile = (file: SavedBackupFile, use: (text: string) => void) => run(async () => {
    const text = await open(file.name);
    if (text !== null) use(text);
    // The folder changed, or can no longer be read, so the list is out of date.
    else setFiles(await list());
  });
  const others = newestFromOtherDevices(files);
  const shown = all ? files : files.slice(0, FIRST_ROWS);
  return (
    <div className="mt-3 border-t border-line/60 pt-3">
      <p className="text-xs font-bold text-ink">Saved files</p>
      {files.length === 0 ? <p className="mt-1 text-[11px] leading-relaxed text-muted">There are no Daystack backups in this folder yet.</p> : (
        <ul aria-label="Saved backup files" className="mt-2 space-y-1.5">
          {shown.map((file) => (
            <li key={file.name}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => openFile(file, (text) => onOpen(file.name, text))}
                className="flex min-h-11 w-full flex-col justify-center rounded-xl border border-line bg-canvas/40 px-3 py-2 text-left transition hover:border-line-strong disabled:opacity-50"
              >
                <span className="text-xs font-semibold text-ink">Open {fileDate(file)}</span>
                <span className={`text-[11px] ${file.recognized ? "text-muted" : "text-warn"}`}>{fileDetail(file, names)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length > shown.length ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => setAll(true)} className={`${buttonClass} mt-1.5 w-full`}>Show all {files.length} files</Button>
      ) : null}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => run(async () => setRemoving(await planTidy()))} className={buttonClass}>
          Tidy folder
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => { setFiles(null); setAll(false); }} className={buttonClass}>Hide files</Button>
      </div>

      {others.length === 0 ? (
        <div role="group" aria-label="Other device" className="mt-3 border-t border-line/60 pt-3">
          <p className="text-xs font-bold text-ink">Other device</p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            No file from another device yet. Choose the same shared folder in Daystack on both devices, and open Daystack there once.
          </p>
        </div>
      ) : others.map((file, index) => {
        const name = fileDeviceName(names, file);
        const title = name || (index === 0 ? "Other device" : `Other device ${index + 1}`);
        return (
          <div key={file.device} role="group" aria-label={title} className="mt-3 border-t border-line/60 pt-3">
            <p className="break-words text-xs font-bold text-ink">{title}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">Newest file: {fileDate(file)}. You see what is missing, different, finished, or deleted before anything changes.</p>
            <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => openFile(file, (text) => onAddFrom(file, text))} className={`${buttonClass} mt-2 w-full`}>
              Add what is missing
            </Button>
            <DeviceNameField
              label="Name the other device"
              name={name}
              hint="Shows on this device only. Leave it empty to remove it, even if the files from that device carry their own name."
              placeholder="Phone"
              onSave={(next) => nameOtherDevice(file.device!, next)}
            />
          </div>
        );
      })}

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing?.length ? `Delete ${removing.length} old ${removing.length === 1 ? "file" : "files"}?` : "Nothing to tidy"}
        description={
          removing?.length
            ? "These are daily files made by Daystack. The last 30 days and the newest good file of each month stay, for each device. Deleted files cannot be brought back from Daystack."
            : "The folder only has files from the last 30 days and one for each month. Files that Daystack did not make, and ones you exported yourself, are never deleted."
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)}>{removing?.length ? "Keep all" : "Close"}</Button>
            {removing?.length ? (
              <Button variant="danger" disabled={disabled} onClick={() => {
                const chosen = removing;
                setRemoving(null);
                run(async () => {
                  await tidy(chosen);
                  setFiles(await list());
                });
              }}>
                Delete {removing.length} {removing.length === 1 ? "file" : "files"}
              </Button>
            ) : null}
          </>
        }
      >
        {removing?.length ? (
          <ul aria-label="Files to delete" className="max-h-64 space-y-1.5 overflow-y-auto rounded-2xl border border-line bg-canvas/30 p-3">
            {removing.map((file) => (
              <li key={file.name} className="text-[11px] leading-relaxed text-muted">
                <span className="break-all font-semibold text-ink">{file.name}</span>
                <br />{fileDetail(file, names)}
              </li>
            ))}
          </ul>
        ) : null}
      </Modal>
    </div>
  );
}
