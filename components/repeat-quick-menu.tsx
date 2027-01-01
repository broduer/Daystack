"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, Repeat2 } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { Button } from "@/components/ui/button";
import { formatShortDate, fromDateInputValue, toDateInputValue } from "@/lib/dates";
import {
  REPEAT_QUICK_CYCLES,
  isRepeatPaused,
  previewPauseRepeatUntil,
  previewQuickRepeatCycle,
  repeatFinishCountLine,
  repeatPausedByLabel,
  repeatStatusLine,
  repeatSummaryLine,
  type QuickRepeatAction,
} from "@/lib/repeat-actions";
import { REPEAT_LABELS, type Item, type RepeatCycle } from "@/lib/types";
import { cn } from "@/lib/utils";

const MENU_WIDTH = 296;
const MENU_ESTIMATE_HEIGHT = 410;

interface MenuPosition {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

type MenuView = "main" | "cycle" | "pause";
type FocusRequest = "first" | "cycle" | "pause";

/** Small repeat menu shared by Today, Week, Search, Vault, and Pantry cards. */
export function RepeatQuickMenu({
  item,
  now,
  className,
}: {
  item: Item;
  now: Date;
  className?: string;
}) {
  const {
    quickRepeatAction,
    changeQuickRepeatCycle,
    pauseQuickRepeatUntil,
  } = useApp();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState<MenuView>("main");
  const [focusRequest, setFocusRequest] = React.useState<FocusRequest>("first");
  const [position, setPosition] = React.useState<MenuPosition | null>(null);
  const [draftCycle, setDraftCycle] = React.useState<RepeatCycle>(item.repeatCycle);
  const [draftPauseUntil, setDraftPauseUntil] = React.useState("");
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const popoverRef = React.useRef<HTMLDivElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const cycleMenuItemRef = React.useRef<HTMLButtonElement>(null);
  const pauseMenuItemRef = React.useRef<HTMLButtonElement>(null);
  const cycleSelectRef = React.useRef<HTMLSelectElement>(null);
  const pauseInputRef = React.useRef<HTMLInputElement>(null);
  const menuId = `repeat-menu-${React.useId().replace(/:/g, "")}`;
  const previewId = `${menuId}-preview`;
  const repeating = item.repeatCycle !== "none";
  const paused = isRepeatPaused(item, now);
  const todayKey = toDateInputValue(now);

  const cyclePreview = React.useMemo(
    () => previewQuickRepeatCycle(item, draftCycle, now),
    [item, draftCycle, now],
  );
  const pausePreview = React.useMemo(
    () => previewPauseRepeatUntil(item, draftPauseUntil, now),
    [item, draftPauseUntil, now],
  );
  const pauseUntilLabel =
    item.repeatPausedUntil && fromDateInputValue(item.repeatPausedUntil)
      ? formatShortDate(fromDateInputValue(item.repeatPausedUntil)!)
      : null;

  const placeMenu = React.useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.max(240, Math.min(MENU_WIDTH, viewportWidth - 16));
    const left = Math.max(8, Math.min(viewportWidth - width - 8, rect.right - width));
    const spaceBelow = viewportHeight - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    const openUp = spaceBelow < MENU_ESTIMATE_HEIGHT && spaceAbove > spaceBelow;
    const maxHeight = Math.max(220, openUp ? spaceAbove : spaceBelow);
    setPosition(
      openUp
        ? { left, width, maxHeight, bottom: viewportHeight - rect.top + 6 }
        : { left, width, maxHeight, top: Math.max(8, rect.bottom + 6) },
    );
  }, []);

  const closeMenu = React.useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setView("main");
    setFocusRequest("first");
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  const openMenu = () => {
    setDraftCycle(item.repeatCycle);
    setDraftPauseUntil(item.repeatPaused && item.repeatPausedUntil ? item.repeatPausedUntil : "");
    setView("main");
    setFocusRequest("first");
    placeMenu();
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (buttonRef.current?.contains(target) || popoverRef.current?.contains(target))) return;
      closeMenu(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeMenu(true);
    };
    const onViewportChange = (event?: Event) => {
      if (event?.type === "scroll") {
        const target = event.target as Node | null;
        if (target && popoverRef.current?.contains(target)) return;
      }
      closeMenu(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, closeMenu]);

  React.useEffect(() => {
    if (!open) return;
    if (view === "cycle") {
      cycleSelectRef.current?.focus();
      return;
    }
    if (view === "pause") {
      pauseInputRef.current?.focus();
      return;
    }
    if (focusRequest === "cycle") {
      cycleMenuItemRef.current?.focus();
      return;
    }
    if (focusRequest === "pause") {
      pauseMenuItemRef.current?.focus();
      return;
    }
    menuRef.current?.querySelector<HTMLButtonElement>('button[role="menuitem"]:not([disabled])')?.focus();
  }, [open, view, focusRequest]);

  if (!repeating) return null;

  const handleAction = (action: QuickRepeatAction) => {
    const { result, keptActions } = runKeptAction("repeat", () =>
      quickRepeatAction(item.id, action),
    );
    if (!result || !result.changed) {
      toast({
        title: "Could not change repeat",
        description: result?.reason ?? "The card may have changed. Try again.",
        tone: "danger",
      });
      return;
    }
    closeMenu(true);
    const line = repeatStatusLine(result.item, now);
    const copy: Record<QuickRepeatAction, { title: string; description: string }> = {
      pause: {
        title: "Repeat paused",
        description: `“${item.title}” is paused by ${repeatPausedByLabel(result.item) ?? "you"}.`,
      },
      resume: {
        title: "Repeat resumed",
        description: `“${item.title}” repeats again.`,
      },
      skip: {
        title: "Skipped to next repeat",
        description: `“${item.title}” moved to its next date.`,
      },
    };
    toast({
      ...copy[action],
      description: line ?? copy[action].description,
      tone: "success",
      ...keptActions,
    });
  };

  const handleSaveCycle = () => {
    if (!cyclePreview.ok || !cyclePreview.changed) return;
    const { result, keptActions } = runKeptAction("repeat", () =>
      changeQuickRepeatCycle(item.id, cyclePreview.cycle),
    );
    if (!result) {
      toast({
        title: "Could not change repeat",
        description: "The card may have changed. Try again.",
        tone: "danger",
      });
      return;
    }
    if (!result.changed) {
      toast({
        title: "Could not change repeat",
        description: result.reason ?? "Pick a different repeat cycle.",
        tone: "danger",
      });
      return;
    }
    closeMenu(true);
    toast({
      title: "Repeat cycle changed",
      description: `“${item.title}” now repeats ${REPEAT_LABELS[result.cycle].toLowerCase()}. Next date: ${result.nextDateLabel}.`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleSavePauseUntil = () => {
    if (!pausePreview.ok || !pausePreview.changed) return;
    const { result, keptActions } = runKeptAction("repeat", () =>
      pauseQuickRepeatUntil(item.id, pausePreview.dateKey),
    );
    if (!result) {
      toast({
        title: "Could not pause repeat",
        description: "The card may have changed. Try again.",
        tone: "danger",
      });
      return;
    }
    if (!result.changed) {
      toast({
        title: "Could not pause repeat",
        description: result.reason ?? "Pick a different date.",
        tone: "danger",
      });
      return;
    }
    const untilDate = fromDateInputValue(result.dateKey);
    const untilLabel = untilDate ? formatShortDate(untilDate) : result.dateKey;
    closeMenu(true);
    toast({
      title: `Repeat paused until ${untilLabel}`,
      description: `“${item.title}” resumes after ${untilLabel}. Next date: ${result.nextDateLabel}.`,
      tone: "success",
      ...keptActions,
    });
  };

  const backToMain = (target: "cycle" | "pause") => {
    setFocusRequest(target);
    setView("main");
  };

  const moveFocus = (direction: 1 | -1 | "first" | "last") => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])') ?? [],
    );
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = 0;
    if (direction === "last") nextIndex = items.length - 1;
    else if (direction === "first") nextIndex = 0;
    else if (direction === 1) nextIndex = current < 0 ? 0 : (current + 1) % items.length;
    else nextIndex = current <= 0 ? items.length - 1 : current - 1;
    items[nextIndex]?.focus();
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Tab") {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    const directions: Record<string, 1 | -1 | "first" | "last"> = {
      ArrowDown: 1,
      ArrowUp: -1,
      Home: "first",
      End: "last",
    };
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    moveFocus(direction);
  };

  const handlePopoverBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (!next) return;
    if (popoverRef.current?.contains(next) || buttonRef.current?.contains(next)) return;
    closeMenu(false);
  };

  const itemClass =
    "flex h-11 w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left text-xs font-semibold text-ink transition hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40";
  const fieldClass =
    "h-11 w-full rounded-xl border border-line bg-canvas/60 px-3 text-sm text-ink outline-none transition focus:border-accent/50 focus:ring-2 focus:ring-accent/15";
  const previewClass = "min-h-9 rounded-xl border border-line/70 bg-canvas/40 px-3 py-2 text-[11px] font-semibold leading-relaxed";

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          if (open) closeMenu(false);
          else openMenu();
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Repeat options for ${item.title}`}
        title="Repeat options"
        className={cn(
          "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-white/[0.06] hover:text-ink",
          open && "bg-white/[0.06] text-ink",
          className,
        )}
      >
        <Repeat2 className="h-4 w-4" strokeWidth={1.9} />
      </button>
      {open && position
        ? createPortal(
            <div
              ref={popoverRef}
              id={menuId}
              style={{
                position: "fixed",
                left: position.left,
                width: position.width,
                maxHeight: position.maxHeight,
                zIndex: 90,
                ...(position.top !== undefined ? { top: position.top } : { bottom: position.bottom }),
              }}
              onBlur={handlePopoverBlur}
              className="overflow-y-auto overscroll-contain rounded-2xl border border-line-strong bg-surface p-1.5 shadow-[0_24px_70px_-16px_rgba(0,0,0,0.9)]"
            >
              {view === "main" ? (
                <div
                  ref={menuRef}
                  role="menu"
                  aria-label={`Repeat options for ${item.title}`}
                  onKeyDown={handleMenuKeyDown}
                >
                  <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-faint">
                    Repeat · {REPEAT_LABELS[item.repeatCycle]}
                  </p>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={paused}
                    onClick={() => handleAction("pause")}
                    className={itemClass}
                  >
                    Pause repeat
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!paused}
                    onClick={() => handleAction("resume")}
                    className={itemClass}
                  >
                    Resume repeat
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={paused}
                    onClick={() => handleAction("skip")}
                    title={paused ? "Resume the repeat before skipping" : undefined}
                    className={itemClass}
                  >
                    Skip next
                  </button>
                  <div role="separator" className="my-1 border-t border-line/70" />
                  <button
                    ref={cycleMenuItemRef}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDraftCycle(item.repeatCycle);
                      setFocusRequest("cycle");
                      setView("cycle");
                    }}
                    className={itemClass}
                  >
                    <span>Change repeat cycle</span>
                    <span className="text-[10px] font-semibold text-faint" aria-hidden="true">
                      {REPEAT_LABELS[item.repeatCycle]}
                    </span>
                  </button>
                  <button
                    ref={pauseMenuItemRef}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDraftPauseUntil(
                        item.repeatPaused && item.repeatPausedUntil ? item.repeatPausedUntil : "",
                      );
                      setFocusRequest("pause");
                      setView("pause");
                    }}
                    className={itemClass}
                  >
                    <span>Pause until date</span>
                    {pauseUntilLabel ? (
                      <span className="text-[10px] font-semibold text-faint" aria-hidden="true">
                        {pauseUntilLabel}
                      </span>
                    ) : null}
                  </button>
                </div>
              ) : view === "cycle" ? (
                <div role="group" aria-label="Change repeat cycle" className="space-y-2.5 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => backToMain("cycle")}
                      className="inline-flex h-9 items-center gap-1 rounded-full px-2 text-[11px] font-bold text-muted transition hover:bg-white/[0.06] hover:text-ink"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
                      Back
                    </button>
                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint">
                      Repeat cycle
                    </p>
                  </div>
                  <label htmlFor={`${menuId}-cycle`} className="block text-xs font-bold text-ink">
                    How often should it repeat?
                  </label>
                  <select
                    ref={cycleSelectRef}
                    id={`${menuId}-cycle`}
                    value={draftCycle}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (REPEAT_QUICK_CYCLES.includes(next as (typeof REPEAT_QUICK_CYCLES)[number])) {
                        setDraftCycle(next as RepeatCycle);
                      }
                    }}
                    className={fieldClass}
                  >
                    {REPEAT_QUICK_CYCLES.map((cycle) => (
                      <option key={cycle} value={cycle}>
                        {REPEAT_LABELS[cycle]}
                      </option>
                    ))}
                  </select>
                  <p
                    id={previewId}
                    data-repeat-preview="cycle"
                    aria-live="polite"
                    className={cn(
                      previewClass,
                      cyclePreview.ok ? "text-muted" : "border-danger/30 bg-danger/[0.06] text-danger",
                    )}
                  >
                    {cyclePreview.ok
                      ? cyclePreview.changed
                        ? `Next date: ${cyclePreview.nextDateLabel}`
                        : `Next date: ${cyclePreview.nextDateLabel} · Choose another cycle to save.`
                      : cyclePreview.error}
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => backToMain("cycle")}
                      className="h-11 px-3.5 text-xs"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!cyclePreview.ok || !cyclePreview.changed}
                      onClick={handleSaveCycle}
                      className="h-11 px-4 text-xs"
                    >
                      Save cycle
                    </Button>
                  </div>
                </div>
              ) : (
                <div role="group" aria-label="Pause repeat until" className="space-y-2.5 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => backToMain("pause")}
                      className="inline-flex h-9 items-center gap-1 rounded-full px-2 text-[11px] font-bold text-muted transition hover:bg-white/[0.06] hover:text-ink"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
                      Back
                    </button>
                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint">
                      Pause until
                    </p>
                  </div>
                  <label htmlFor={`${menuId}-until`} className="block text-xs font-bold text-ink">
                    Pause until which date?
                  </label>
                  <input
                    ref={pauseInputRef}
                    id={`${menuId}-until`}
                    type="date"
                    min={todayKey}
                    value={draftPauseUntil}
                    onChange={(event) => setDraftPauseUntil(event.target.value)}
                    aria-describedby={previewId}
                    className={fieldClass}
                  />
                  <p
                    id={previewId}
                    data-repeat-preview="pause"
                    aria-live="polite"
                    className={cn(
                      previewClass,
                      pausePreview.ok ? "text-muted" : "border-danger/30 bg-danger/[0.06] text-danger",
                    )}
                  >
                    {pausePreview.ok
                      ? `Paused until ${formatShortDate(fromDateInputValue(pausePreview.dateKey)!)} · Next date: ${pausePreview.nextDateLabel}`
                      : draftPauseUntil.trim() === ""
                        ? "Pick a date to see the next repeat date. The repeat resumes after that day."
                        : pausePreview.error}
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => backToMain("pause")}
                      className="h-11 px-3.5 text-xs"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!pausePreview.ok || !pausePreview.changed}
                      onClick={handleSavePauseUntil}
                      className="h-11 px-4 text-xs"
                    >
                      Pause until
                    </Button>
                  </div>
                </div>
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/**
 * Lines under a repeating card: when the last copy was finished, who paused
 * it, and when the next copy lands, plus a one-tap Skip this cycle action
 * with one kept Undo copy through the shared repeat slot.
 */
export function RepeatSummaryLine({
  item,
  now,
  className,
}: {
  item: Item;
  now: Date;
  className?: string;
}) {
  const { quickRepeatAction, items } = useApp();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const line = repeatSummaryLine(item, now);
  if (!line) return null;
  const finishLine = repeatFinishCountLine(items, item);
  const paused = isRepeatPaused(item, now);
  const canSkip = item.status !== "done";

  const handleSkip = () => {
    const { result, keptActions } = runKeptAction("repeat", () =>
      quickRepeatAction(item.id, "skip"),
    );
    if (!result || !result.changed) {
      toast({
        title: "Could not skip this cycle",
        description: result?.reason ?? "The card may have changed. Try again.",
        tone: "danger",
      });
      return;
    }
    toast({
      title: "Skipped this cycle",
      description: repeatSummaryLine(result.item, now) ?? `“${item.title}” moved to its next date.`,
      tone: "success",
      ...keptActions,
    });
  };

  return (
    <div
      data-repeat-summary-row
      className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5", className)}
    >
      <p
        data-repeat-summary
        className={cn(
          "text-[11px] font-semibold leading-relaxed",
          paused ? "text-warn" : "text-muted",
        )}
      >
        {line}
      </p>
      {canSkip ? (
        <button
          type="button"
          onClick={handleSkip}
          disabled={paused}
          aria-label={`Skip this cycle for ${item.title}`}
          title={paused ? "Resume the repeat before skipping" : "Skip this cycle"}
          className="inline-flex min-h-11 items-center rounded-full px-2.5 text-[11px] font-bold text-accent transition hover:bg-accent/10 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Skip this cycle
        </button>
      ) : null}
      {finishLine ? (
        <p
          data-repeat-finish-count
          className="w-full text-[11px] font-semibold leading-relaxed text-muted"
        >
          {finishLine}
        </p>
      ) : null}
    </div>
  );
}
