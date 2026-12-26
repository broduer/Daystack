"use client";

import Link from "next/link";
import { X } from "lucide-react";

export interface KeptUndoNoticeBannerProps {
  /** Message to show. Null hides the card but keeps the live region mounted. */
  message: string | null;
  /** "warn" for another-tab Recovery changes, "accent" for a pending run. */
  tone: "warn" | "accent";
  liveDataAttribute: string;
  bannerDataAttribute: string;
  linkDataAttribute: string;
  dismissLabel: string;
  onDismiss: () => void;
}

/**
 * One banner shell for the short Recovery notices shown outside Settings. It
 * keeps a polite live region mounted, links to the Recovery card, and lets the
 * user dismiss the card. Each notice supplies its own message and data hooks.
 */
export function KeptUndoNoticeBanner({
  message,
  tone,
  liveDataAttribute,
  bannerDataAttribute,
  linkDataAttribute,
  dismissLabel,
  onDismiss,
}: KeptUndoNoticeBannerProps) {
  const liveAttrs = { [liveDataAttribute]: "" };
  const bannerAttrs = { [bannerDataAttribute]: "" };
  const linkAttrs = { [linkDataAttribute]: "" };
  const toneClass =
    tone === "warn" ? "border-warn/30 bg-warn/[0.07]" : "border-accent/30 bg-accent/[0.07]";

  return (
    <>
      <p
        {...liveAttrs}
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {message ?? ""}
      </p>
      {message ? (
        <div
          {...bannerAttrs}
          className={`mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2 ${toneClass}`}
        >
          <p className="min-w-0 flex-1 text-[11px] font-semibold leading-relaxed text-ink">
            {message}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href="/settings#settings-recovery"
              {...linkAttrs}
              className="inline-flex min-h-11 items-center rounded-full border border-line bg-canvas/60 px-3 text-xs font-bold text-accent transition hover:border-accent/40 hover:bg-accent/10"
            >
              Open Recovery
            </Link>
            <button
              type="button"
              onClick={onDismiss}
              aria-label={dismissLabel}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint transition hover:bg-white/[0.06] hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
