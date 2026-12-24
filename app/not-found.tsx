import Link from "next/link";
import { LogoMark } from "@/components/logo";

export default function NotFound() {
  return (
    <div className="flex min-h-[60dvh] animate-fade flex-col items-start justify-center py-10">
      <span className="flex h-14 w-14 items-center justify-center rounded-3xl border border-line bg-surface-2">
        <LogoMark className="h-9 w-9" />
      </span>
      <p className="mt-6 text-[11px] font-bold uppercase tracking-[0.2em] text-muted">404 · Nothing stacked here</p>
      <h1 className="mt-3 max-w-lg text-balance font-display text-5xl font-semibold leading-[0.98] tracking-[-0.035em] text-ink">
        This corner of the stack is empty.
      </h1>
      <p className="mt-4 max-w-md text-[15px] leading-relaxed text-muted">
        The page you were looking for moved or never existed. Your cards are still safe on the Today stack.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex h-12 items-center justify-center rounded-full bg-accent px-6 text-sm font-bold text-accent-ink transition hover:bg-accent-strong active:scale-95"
      >
        Back to Today
      </Link>
    </div>
  );
}
