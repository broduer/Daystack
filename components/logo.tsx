import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={cn("h-9 w-9", className)}>
      <rect x="7" y="24" width="24" height="8" rx="4" fill="#2c3324" />
      <rect x="10" y="15.5" width="24" height="8" rx="4" fill="#d9dccb" />
      <rect x="5" y="7" width="25" height="8" rx="4" fill="#c9f26b" />
      <circle cx="33.5" cy="31" r="2.2" fill="#c9f26b" />
    </svg>
  );
}

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark className="h-8 w-8" />
      {!compact ? (
        <span className="font-display text-[1.55rem] font-semibold leading-none tracking-[-0.02em] text-ink">
          Daystack
        </span>
      ) : null}
    </span>
  );
}
