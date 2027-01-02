"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import type { DeviceDifference } from "@/lib/device-differences";
import { formatShortDate, parseIso } from "@/lib/dates";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";

const FIRST_CARDS = 5;

interface Row {
  id: string;
  title: string;
  text: string;
  action: string;
  picked: boolean;
  pick: (use: boolean) => void;
}

/** Cards that the other device finished or deleted. Nothing is picked at first. */
export function OtherDeviceChanges({
  name,
  finished,
  deletedThere,
  theirs,
  deleting,
  onFinish,
  onDelete,
  onAll,
}: {
  /** The other device in a sentence, such as "Phone" or "the other device". */
  name: string;
  finished: readonly DeviceDifference[];
  deletedThere: readonly Item[];
  theirs: ReadonlySet<string>;
  deleting: readonly string[];
  onFinish: (id: string, use: boolean) => void;
  onDelete: (id: string, use: boolean) => void;
  onAll: (use: boolean) => void;
}) {
  const [all, setAll] = React.useState(false);
  const rows: Row[] = [
    ...finished.map((entry): Row => {
      const at = parseIso(entry.there.completedAt);
      const more = entry.details.filter((detail) => detail.label !== "Status").map((detail) => `${detail.label}: ${detail.there}`);
      return {
        id: entry.id,
        title: entry.here.title,
        text: `Finished there${at ? ` on ${formatShortDate(at)}` : ""}.${more.length > 0 ? ` Also takes over ${more.join(", ")}.` : ""}`,
        action: "Finish",
        picked: theirs.has(entry.id),
        pick: (use) => onFinish(entry.id, use),
      };
    }),
    ...deletedThere.map((item): Row => ({
      id: item.id,
      title: item.title,
      text: `Deleted there. ${item.status === "done" ? "Finished" : "Still open"} here.`,
      action: "Delete",
      picked: deleting.includes(item.id),
      pick: (use) => onDelete(item.id, use),
    })),
  ];
  if (rows.length === 0) return null;
  const everything = rows.every((row) => row.picked);
  const shown = all ? rows : rows.slice(0, FIRST_CARDS);
  const parts = [
    finished.length > 0 ? `${finished.length} finished` : "",
    deletedThere.length > 0 ? `${deletedThere.length} deleted` : "",
  ].filter(Boolean).join(" and ");
  return (
    <section aria-labelledby="other-device-changes-title" className="space-y-2">
      <h3 id="other-device-changes-title" className="break-words text-xs font-bold text-ink">{parts} on {name}</h3>
      <p className="text-[11px] leading-relaxed text-muted">These cards stay here as they are unless you do the same. You see the result below before you save.</p>
      <Button type="button" variant={everything ? "outline" : "secondary"} size="sm" onClick={() => onAll(!everything)} className="h-11 w-full px-3 text-xs">
        {everything ? "Keep them as they are" : rows.length === 1 ? "Do the same here" : `Do the same here for all ${rows.length}`}
      </Button>
      {shown.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-canvas/30 px-3 py-2.5">
          <div className="min-w-0 flex-1 basis-36">
            <p className="break-words text-xs font-bold text-ink">{row.title}</p>
            <p className="mt-0.5 break-words text-[11px] leading-snug text-muted">{row.text}</p>
          </div>
          <div role="group" aria-label={`${row.title} here`} className="inline-flex shrink-0 rounded-full border border-line bg-canvas/50 p-0.5">
            {[false, true].map((use) => (
              <button
                key={String(use)}
                type="button"
                aria-pressed={row.picked === use}
                onClick={() => row.pick(use)}
                className={cn(
                  "inline-flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-[11px] font-bold transition-colors",
                  row.picked === use ? "bg-accent text-accent-ink" : "text-muted hover:bg-white/[0.05] hover:text-ink",
                )}
              >
                {use ? row.action : "Keep"}
              </button>
            ))}
          </div>
        </div>
      ))}
      {rows.length > shown.length ? (
        <button type="button" onClick={() => setAll(true)} className="h-11 w-full rounded-full text-xs font-semibold text-muted hover:text-ink">Show all {rows.length} cards</button>
      ) : null}
    </section>
  );
}
