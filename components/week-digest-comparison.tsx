"use client";

import { buildWeekDigestComparison, type WeekDigestComparisonDirection } from "@/lib/week-digest-comparison";
import type { WeekDigest } from "@/lib/week-digest";
import type { WeekDigestArchiveEntry } from "@/lib/week-digest-archive";

function Change({ direction, difference }: { direction: WeekDigestComparisonDirection; difference: string }) {
  const arrow = direction === "up" ? "↑" : direction === "down" ? "↓" : "=";
  const text = direction === "up" ? `Up ${difference}` : direction === "down" ? `Down ${difference}` : "Same";
  return <span className="font-semibold text-ink"><span aria-hidden="true">{arrow} </span>{text}</span>;
}

/** Compare the current digest to a saved snapshot. */
export function WeekDigestComparison({ current, saved }: { current: WeekDigest; saved: WeekDigestArchiveEntry }) {
  const comparison = buildWeekDigestComparison(current, saved);
  return (
    <details className="mt-2 rounded-xl border border-line/70 bg-canvas/30 px-3">
      <summary className="flex min-h-11 cursor-pointer items-center text-xs font-bold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        Compare with current digest
      </summary>
      <div className="space-y-2 pb-3 text-xs leading-relaxed text-muted">
        <p className="break-words">Current: {current.rangeLabel} · made {current.madeLabel}</p>
        <p className="break-words">Saved: {saved.digest.rangeLabel} · made {saved.digest.madeLabel}</p>
        <ul className="space-y-2">
          {[...comparison.counts, ...(comparison.cooked ? [comparison.cooked] : []), comparison.savings].map((row) => (
            <li key={row.label} className="break-words">
              <span className="font-semibold text-ink">{row.label}: </span>
              <Change direction={row.direction} difference={row.difference} />
              <span> · current {row.current} · saved {row.saved}</span>
            </li>
          ))}
          {comparison.cooked ? null : (
            <li className="break-words">
              <span className="font-semibold text-ink">Cooked food rows: </span>
              <span>Cannot compare. The saved digest has no weekly cooked count.</span>
            </li>
          )}
        </ul>
        <p>Food saved is an estimate.</p>
      </div>
    </details>
  );
}
