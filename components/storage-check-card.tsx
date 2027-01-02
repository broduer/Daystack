"use client";

import * as React from "react";
import { HardDrive } from "lucide-react";
import { useStorageUsage } from "@/components/use-storage-usage";
import {
  LOCAL_STORAGE_ESTIMATE,
  STORAGE_GROUP_LABELS,
  STORAGE_LEVEL_TITLES,
  formatStorageSize,
  storageAdvice,
  storagePercent,
} from "@/lib/storage-usage";
import { cn } from "@/lib/utils";

/** How much browser space Daystack uses, what takes it, and what to do when it runs low. */
export function StorageCheckCard() {
  const usage = useStorageUsage();
  const [origin, setOrigin] = React.useState<{ usage: number; quota: number } | null>(null);
  const titleId = React.useId();

  React.useEffect(() => {
    let active = true;
    void navigator.storage?.estimate?.().then(
      ({ usage: used, quota }) => { if (active && used !== undefined && quota) setOrigin({ usage: used, quota }); },
      () => undefined,
    );
    return () => { active = false; };
  }, []);

  if (!usage) return null;
  const { level, ratio, used, groups } = usage;
  const warn = level !== "ok";
  const danger = level === "critical" || level === "full";
  return (
    <section
      aria-labelledby={titleId}
      data-storage-level={level}
      className={cn(
        "mt-7 rounded-[2rem] border p-4 shadow-card sm:p-6",
        danger ? "border-danger/40 bg-danger/[0.07]" : warn ? "border-warn/30 bg-warn/[0.07]" : "border-line bg-surface/80",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-faint">
            <HardDrive className="h-3.5 w-3.5 text-accent" strokeWidth={2} aria-hidden="true" />
            Storage
          </p>
          <h2 id={titleId} className={cn("mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em]", danger ? "text-danger" : warn ? "text-warn" : "text-ink")}>
            {STORAGE_LEVEL_TITLES[level]}
          </h2>
        </div>
        <span className="rounded-full border border-line bg-canvas/45 px-2.5 py-1 text-[11px] font-bold text-muted">{storagePercent(ratio)} used</span>
      </div>
      <div
        role="meter"
        aria-label="Space used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        className="mt-4 h-2 overflow-hidden rounded-full bg-canvas/70"
      >
        <div className={cn("h-full rounded-full", danger ? "bg-danger" : warn ? "bg-warn" : "bg-accent")} style={{ width: `${Math.max(1, ratio * 100)}%` }} />
      </div>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Your data uses {formatStorageSize(used)} of about {formatStorageSize(LOCAL_STORAGE_ESTIMATE)}.
      </p>
      {warn ? <p role="status" className={cn("mt-2 text-sm font-semibold leading-relaxed", danger ? "text-danger" : "text-warn")}>{storageAdvice(usage)}</p> : null}
      <ul aria-label="What uses the space" className="mt-3 space-y-1.5 rounded-2xl border border-line/70 bg-canvas/30 p-3">
        {groups.map(({ id, size }) => (
          <li key={id} className="flex justify-between gap-3 text-xs">
            <span className="text-muted">{STORAGE_GROUP_LABELS[id]}</span>
            <span className="shrink-0 font-semibold text-ink">{formatStorageSize(size)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] leading-relaxed text-faint">
        Browsers do not say their exact limit, so this is an estimate. Undo copies leave by themselves after 24 hours.
        {origin ? ` The offline app and daily copy have their own space: ${formatStorageSize(origin.usage)} of ${formatStorageSize(origin.quota)}, counted with everything else Daystack keeps here.` : ""}
      </p>
    </section>
  );
}
