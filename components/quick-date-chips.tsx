"use client";

import { QUICK_DATE_SHORTCUTS, quickDateShortcutKey } from "@/lib/quick-dates";
import { cn } from "@/lib/utils";

/** One-tap due dates that fill the date input. Nothing is saved until the form is saved. */
export function QuickDateChips({
  value,
  onChange,
  now = new Date(),
  label = "Quick due dates",
}: {
  value: string;
  onChange: (dateKey: string) => void;
  now?: Date;
  label?: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {QUICK_DATE_SHORTCUTS.map((shortcut) => {
        const dateKey = quickDateShortcutKey(shortcut.id, now);
        const selected = value === dateKey;
        return (
          <button
            key={shortcut.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(dateKey)}
            className={cn(
              "inline-flex h-11 items-center rounded-full border px-3.5 text-xs font-bold transition",
              selected
                ? "border-accent/50 bg-accent text-accent-ink"
                : "border-line bg-canvas/45 text-muted hover:border-line-strong hover:text-ink",
            )}
          >
            {shortcut.label}
          </button>
        );
      })}
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          className="inline-flex h-11 items-center rounded-full border border-transparent px-3 text-xs font-semibold text-faint transition hover:bg-white/[0.05] hover:text-ink"
        >
          Clear date
        </button>
      ) : null}
    </div>
  );
}
