"use client";

import * as React from "react";
import type { DeviceDifference } from "@/lib/device-differences";
import { cn } from "@/lib/utils";

const FIRST_CARDS = 5;

/** Cards that differ between two devices, side by side. One tap keeps a version. */
export function DeviceDifferences({
  name,
  differences,
  theirs,
  onChoose,
}: {
  /** The other device, such as "Phone" or "Other device". */
  name: string;
  differences: readonly DeviceDifference[];
  /** Ids of cards where the other device's version is kept. */
  theirs: ReadonlySet<string>;
  onChoose: (id: string, useTheirs: boolean) => void;
}) {
  const [all, setAll] = React.useState(false);
  if (differences.length === 0) return null;
  const shown = all ? differences : differences.slice(0, FIRST_CARDS);
  return (
    <section aria-labelledby="device-differences-title" className="space-y-2">
      <h3 id="device-differences-title" className="text-xs font-bold text-ink">
        {differences.length} {differences.length === 1 ? "card is" : "cards are"} different on each device
      </h3>
      <p className="text-[11px] leading-relaxed text-muted">Daystack cannot tell which one is newer. This device’s version stays unless you pick the other one.</p>
      {shown.map((entry) => (
        <div key={entry.id} role="group" aria-label={`${entry.here.title} versions`} className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-canvas/30 p-2.5">
          <p className="col-span-2 break-words text-xs font-bold text-ink">{entry.here.title}</p>
          {([false, true] as const).map((other) => {
            const selected = theirs.has(entry.id) === other;
            return (
              <button
                key={String(other)}
                type="button"
                aria-pressed={selected}
                onClick={() => onChoose(entry.id, other)}
                className={cn(
                  "flex min-h-11 min-w-0 flex-col rounded-xl border px-2.5 py-2 text-left transition-colors",
                  selected ? "border-accent bg-accent/[0.1]" : "border-line bg-canvas/40 hover:border-line-strong",
                )}
              >
                <span className={cn("max-w-full break-words text-[11px] font-bold", selected ? "text-accent" : "text-muted")}>
                  {other ? name : "This device"}{selected ? " · kept" : ""}
                </span>
                {entry.details.map((detail) => (
                  <span key={detail.label} className="mt-1 block w-full break-words text-[11px] leading-snug text-muted">
                    {detail.label}: <span className="font-semibold text-ink">{other ? detail.there : detail.here}</span>
                  </span>
                ))}
              </button>
            );
          })}
        </div>
      ))}
      {differences.length > shown.length ? (
        <button type="button" onClick={() => setAll(true)} className="h-11 w-full rounded-full text-xs font-semibold text-muted hover:text-ink">
          Show all {differences.length} cards
        </button>
      ) : null}
    </section>
  );
}
