"use client";

import * as React from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { useDamagedData } from "@/components/use-damaged-data";
import { readBrowserStorageValueStrict, replaceBrowserStorageValues } from "@/lib/browser-storage";
import { damagedDataText, damagedSectionName, findDamagedData, type DamagedSection, type StorageWrite } from "@/lib/damaged-data";
import { toDateInputValue } from "@/lib/dates";
import { deepEqual } from "@/lib/deep-equal";

function repairDescription(section: DamagedSection): string {
  const name = damagedSectionName(section.id);
  const effect =
    section.id === "cards"
      ? "This deletes the original copy. Cards you can see in the app stay as they are."
      : section.readable > 0
        ? `This removes ${section.missing} unreadable ${section.missing === 1 ? "row" : "rows"} and keeps the other ${section.readable}.`
        : `Nothing in ${name} can be read, so this clears it.`;
  return `${effect} Download the original first if you want to keep it. You can undo right after, from the message.`;
}

/** Lists saved data that cannot be fully read, with its original text and a repair. */
export function DamagedDataCard({ className }: { className?: string }) {
  const { damaged, refresh } = useDamagedData();
  const { toast } = useToast();
  const [pending, setPending] = React.useState<DamagedSection | null>(null);
  const titleId = React.useId();

  const download = (section: DamagedSection) => {
    if (section.raw === null) return;
    const url = URL.createObjectURL(new Blob([section.raw], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `daystack-original-${section.id}-${toDateInputValue(new Date())}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const undoRepair = (written: StorageWrite[], previous: StorageWrite[]) => {
    let unchanged = false;
    try {
      unchanged = written.every(({ key, value }) => readBrowserStorageValueStrict(key) === value);
    } catch {
      // Reported below.
    }
    const undone = unchanged && replaceBrowserStorageValues(previous, undefined, false);
    refresh();
    toast(
      undone
        ? { title: "Repair undone", description: "The original data is back.", tone: "success" }
        : { title: "Could not undo the repair", description: "The data changed after the repair, or storage is blocked.", tone: "danger" },
    );
  };

  const confirmRepair = () => {
    const section = pending;
    setPending(null);
    if (!section) return;
    // Another tab or a normal save may have changed the data since it was listed.
    const current = findDamagedData(readBrowserStorageValueStrict).find((entry) => entry.id === section.id);
    if (!current || !deepEqual(current, section)) {
      refresh();
      toast({ title: "Nothing was repaired", description: "This data changed after you opened the message. Check the list again." });
      return;
    }
    let previous: StorageWrite[];
    try {
      previous = section.repairWrites.map(({ key }) => ({ key, value: readBrowserStorageValueStrict(key) }));
    } catch {
      previous = [];
    }
    const repaired = previous.length > 0 && replaceBrowserStorageValues(section.repairWrites);
    refresh();
    if (!repaired) {
      toast({ title: "Could not repair this data", description: "Browser storage blocked the change. Nothing was repaired.", tone: "danger" });
      return;
    }
    // Stores may tidy the saved text while they pick it up, so compare with what is there now.
    const written = section.repairWrites.map(({ key }) => ({ key, value: readBrowserStorageValueStrict(key) }));
    const name = damagedSectionName(section.id);
    toast({
      title: "Data repaired",
      description: section.id === "cards" ? "The original copy was deleted." : section.readable > 0 ? `Readable ${name} were kept.` : `The unreadable ${name.replace(/^(saved|the) /, "")} data was cleared.`,
      tone: "success",
      duration: 9000,
      action: { label: "Undo", onClick: () => undoRepair(written, previous) },
    });
  };

  if (damaged.length === 0 && !pending) return null;
  return (
    <section aria-labelledby={titleId} className={className}>
      <div className="rounded-3xl border border-warn/30 bg-warn/[0.07] p-4 sm:p-5">
        <h2 id={titleId} className="text-sm font-bold text-warn">Some saved data could not be read</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          The original is still on this device, but later changes can replace it. Download it, then repair to keep only what can be read.
        </p>
        <ul className="mt-3 space-y-3">
          {damaged.map((section) => {
            const name = damagedSectionName(section.id);
            return (
              <li key={section.id} className="rounded-2xl border border-line/70 bg-canvas/40 p-3">
                <p className="break-words text-xs font-semibold text-ink">{damagedDataText(section, "device")}</p>
                {section.raw === null ? (
                  <p className="mt-1 text-[11px] text-muted">The browser blocked this data, so it cannot be downloaded or repaired.</p>
                ) : (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Button type="button" variant="secondary" size="sm" className="h-11 px-3 text-xs" aria-label={`Download original ${name}`} onClick={() => download(section)}>
                      <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                      Download
                    </Button>
                    <Button type="button" variant="outline" size="sm" className="h-11 px-3 text-xs" aria-label={`Repair ${name}`} onClick={() => setPending(section)}>
                      Repair
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <ConfirmDialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title={pending ? `Repair ${damagedSectionName(pending.id)}?` : "Repair saved data?"}
        description={pending ? repairDescription(pending) : ""}
        confirmLabel="Repair"
        onConfirm={confirmRepair}
      />
    </section>
  );
}
