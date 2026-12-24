import * as React from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  titleClassName,
  className,
}: {
  eyebrow: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  titleClassName?: string;
  className?: string;
}) {
  return (
    <header className={cn("animate-rise", className)}>
      <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-muted">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
        <span className="min-w-0">{eyebrow}</span>
      </p>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1
            className={cn(
              "text-balance font-display text-[2.6rem] font-semibold leading-[0.98] tracking-[-0.035em] text-ink sm:text-6xl",
              titleClassName,
            )}
          >
            {title}
          </h1>
          {description ? (
            <div className="mt-3.5 max-w-xl text-pretty text-[15px] leading-relaxed text-muted">{description}</div>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
