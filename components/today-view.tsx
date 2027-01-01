"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Plus,
  RotateCw,
  Sparkles,
  TimerReset,
  Utensils,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ItemCard } from "@/components/item-card";
import { CategoryIcon } from "@/components/category-icon";
import { FocusPlanner } from "@/components/focus-planner";
import { CardDuplicateTidy, MergeCardsDialog } from "@/components/card-merge";
import { SafetyReplaceDialog } from "@/components/safety-replace-dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { useApp } from "@/components/app-provider";
import { useFocus } from "@/components/focus-provider";
import { useNow } from "@/components/hooks";
import { buildStack, isItemActive, type ScoredItem, type StackBucket } from "@/lib/stack";
import { buildVault } from "@/lib/vault";
import { foodSavedThisWeek, loopsClosedThisWeek } from "@/lib/week";
import { focusMinutesOnDay } from "@/lib/focus-log";
import { formatLongDate, formatMoney, formatShortDate, parseIso } from "@/lib/dates";
import { findCardDuplicateGroups, type CardMergePreviewOk } from "@/lib/card-merge";
import type { Item } from "@/lib/types";

const SECTION_COPY: Record<StackBucket, { title: string; hint: string }> = {
  now: { title: "Do Now", hint: "Urgent or expiring within a day. Clear these first." },
  today: { title: "Today", hint: "Worth finishing before the day is done." },
  week: { title: "This Week", hint: "Room to breathe. Pick these up when you have a moment." },
};

export function TodayView() {
  const { items, hydrated, loadDemo, wakeItem, mergeCards, itemHistory, safetyUndo } = useApp();
  const { history } = useFocus();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const router = useRouter();
  const now = useNow();
  const stack = React.useMemo(() => buildStack(items, now), [items, now]);
  const vault = React.useMemo(() => buildVault(items, now), [items, now]);
  const loops = React.useMemo(() => loopsClosedThisWeek(items, now), [items, now]);
  const saved = React.useMemo(() => foodSavedThisWeek(items, now), [items, now]);
  const focusToday = React.useMemo(() => focusMinutesOnDay(history, now), [history, now]);
  const duplicateGroups = React.useMemo(
    () => findCardDuplicateGroups(items, now, itemHistory),
    [items, now, itemHistory],
  );
  const [mergePreview, setMergePreview] = React.useState<CardMergePreviewOk | null>(null);
  const [mergeError, setMergeError] = React.useState<string | null>(null);
  const [replaceSafetyOpen, setReplaceSafetyOpen] = React.useState(false);

  const snoozed = React.useMemo(
    () =>
      items
        .filter((item) => item.status === "snoozed" && !isItemActive(item, now))
        .sort((a, b) => (parseIso(a.snoozedUntil)?.getTime() ?? 0) - (parseIso(b.snoozedUntil)?.getTime() ?? 0)),
    [items, now],
  );

  const stackCount = stack.now.length + stack.today.length + stack.week.length;
  const hasActive = stackCount > 0 || stack.later.length > 0;

  const handleDemo = () => {
    if (safetyUndo) {
      setReplaceSafetyOpen(true);
      return;
    }
    const count = loadDemo();
    if (count < 0) {
      if (safetyUndo) setReplaceSafetyOpen(true);
      else {
        toast({
          title: "Could not load demo mode",
          description: "Browser storage blocked the change. Some saved archives may have changed. Check Safety Undo and try again.",
          tone: "danger",
        });
      }
      return;
    }
    toast({ title: "Demo mode loaded", description: `${count} cards are ready to explore.`, tone: "success" });
  };

  const confirmReplaceSafety = () => {
    const count = loadDemo({ replaceSafety: true });
    setReplaceSafetyOpen(false);
    if (count >= 0) {
      toast({
        title: "Demo mode loaded",
        description: `${count} cards are ready to explore. A safety copy of your previous data is kept for 24 hours.`,
        tone: "success",
      });
    } else {
      toast({
        title: "Could not load demo mode",
        description: "Browser storage blocked the change. Some saved archives may have changed. Check Safety Undo and try again.",
        tone: "danger",
      });
    }
  };

  const handleMergeConfirm = () => {
    if (!mergePreview) return;
    const preview = mergePreview;
    const { result: outcome, keptActions } = runKeptAction("cardMerge", () =>
      mergeCards(preview),
    );
    if (!outcome.ok) {
      setMergeError(outcome.error);
      toast({ title: "Could not merge cards", description: outcome.error, tone: "danger" });
      return;
    }
    setMergePreview(null);
    setMergeError(null);
    toast({
      title: `Merged ${preview.count} cards into ${preview.title}`,
      description: "One card keeps the details, repeat, and folded history.",
      tone: "success",
      ...keptActions,
    });
  };

  const handleWake = (item: Item) => {
    const { result: woke, keptActions } = runKeptAction("cardSnooze", () => wakeItem(item.id));
    if (!woke) {
      toast({ title: "Card is already awake", description: `“${item.title}” is back on your stack.` });
      return;
    }
    toast({
      title: `Back on the stack · ${item.title}`,
      description: "It is open again and sorted by urgency.",
      ...keptActions,
    });
  };

  if (!hydrated) return null;

  return (
    <div className="max-w-4xl animate-fade">
      <PageHeader
        eyebrow={formatLongDate(now)}
        title={
          <>
            Today<span className="text-accent">.</span>
          </>
        }
        description={
          <>
            Dump everything. <span className="text-ink">Do the next thing.</span> Your stack is sorted by what is
            urgent, expiring, quick to finish, or worth money.
          </>
        }
      />

      {items.length === 0 ? (
        <EmptyToday onDemo={handleDemo} />
      ) : (
        <>
          <div className="mt-7 grid grid-cols-2 gap-2 sm:max-w-2xl sm:grid-cols-4 sm:gap-3">
            <StatTile
              href="/week"
              icon={<CheckCircle2 className="h-4 w-4" />}
              value={String(loops.length)}
              label={loops.length === 1 ? "loop closed" : "loops closed"}
              accent
            />
            <StatTile
              href="/week"
              icon={<Utensils className="h-4 w-4" />}
              value={formatMoney(saved)}
              label="food saved"
            />
            <StatTile
              href="/vault"
              icon={<Wallet className="h-4 w-4" />}
              value={formatMoney(vault.dueThisMonth)}
              label="due this month"
            />
            <StatTile
              href="/week"
              icon={<TimerReset className="h-4 w-4" />}
              value={`${focusToday} min`}
              label="focus today"
            />
          </div>

          {hasActive ? <FocusPlanner items={items} now={now} /> : null}

          {duplicateGroups.length > 0 ? (
            <div className="mt-6">
              <CardDuplicateTidy
                groups={duplicateGroups}
                onPreview={(preview) => {
                  setMergeError(null);
                  setMergePreview(preview);
                }}
              />
            </div>
          ) : null}

          {stackCount === 0 ? (
            <div className="mt-8 animate-rise rounded-3xl border border-line bg-surface/80 p-6 text-center shadow-card sm:p-8">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/10 text-accent">
                <CalendarDays className="h-5 w-5" strokeWidth={1.9} />
              </span>
              <h2 className="mt-4 font-display text-2xl font-semibold">A clear week ahead.</h2>
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
                Nothing is due in the next seven days. Anything further out waits quietly in Vault, Pantry, and Week
                until it is a week away.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button variant="primary" onClick={() => router.push("/dump")}>
                  <Plus className="h-4 w-4" strokeWidth={2.2} />
                  Dump something
                </Button>
                <Button variant="secondary" onClick={() => router.push("/week")}>
                  Open this week
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-9 space-y-9 sm:space-y-11">
              {(Object.keys(SECTION_COPY) as StackBucket[]).map((bucket) => {
                const entries = stack[bucket];
                if (entries.length === 0) return null;
                const copy = SECTION_COPY[bucket];
                return (
                  <section key={bucket} aria-labelledby={`stack-${bucket}`} className="scroll-mt-24">
                    <div className="mb-4 flex items-end justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={
                              bucket === "now"
                                ? "h-2 w-2 shrink-0 rounded-full bg-accent shadow-[0_0_0_4px_rgba(201,242,107,0.12)]"
                                : bucket === "today"
                                  ? "h-2 w-2 shrink-0 rounded-full bg-ink/80"
                                  : "h-2 w-2 shrink-0 rounded-full bg-line-strong"
                            }
                            aria-hidden="true"
                          />
                          <h2
                            id={`stack-${bucket}`}
                            className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.025em] text-ink"
                          >
                            {copy.title}
                          </h2>
                          <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-bold leading-none text-muted">
                            {entries.length}
                          </span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-faint sm:text-[13px]">{copy.hint}</p>
                      </div>
                    </div>
                    <div className="space-y-3">
                      {entries.map((entry, index) => (
                        <ItemCard key={entry.item.id} entry={entry} now={now} index={index} />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          )}

          {stack.later.length > 0 ? (
            <Disclosure
              summary={`Later · ${stack.later.length} ${stack.later.length === 1 ? "card" : "cards"} more than a week out`}
              note="These join your main stack automatically when they are seven days away."
            >
              {stack.later.map((entry) => (
                <CompactRow key={entry.item.id} entry={entry} />
              ))}
            </Disclosure>
          ) : null}

          {snoozed.length > 0 ? (
            <Disclosure
              summary={`Snoozed · ${snoozed.length} ${snoozed.length === 1 ? "card" : "cards"}`}
              note="Snoozed cards wake up on their own tomorrow morning. Bring one back sooner if you are ready."
            >
              {snoozed.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 border-b border-line/60 px-4 py-3 last:border-b-0"
                >
                  <CategoryIcon category={item.category} className="h-9 w-9 rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{item.title}</p>
                    <p className="mt-0.5 text-[11px] text-faint">
                      {item.snoozedUntil ? `Comes back ${formatShortDate(item.snoozedUntil)}` : "Snoozed"}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" className="h-9 shrink-0 px-3 text-xs" onClick={() => handleWake(item)}>
                    <RotateCw className="h-3.5 w-3.5" strokeWidth={2} />
                    Wake
                  </Button>
                </div>
              ))}
            </Disclosure>
          ) : null}

          <div className="mt-10 flex items-center justify-between gap-3 rounded-3xl border border-dashed border-line-strong bg-surface/40 px-4 py-4 sm:px-5">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">Something else on your mind?</p>
              <p className="mt-0.5 text-xs leading-relaxed text-faint">A bill, a receipt, or a two-second thought. Dump it.</p>
            </div>
            <Link
              href="/dump"
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-accent px-4 text-sm font-bold text-accent-ink transition hover:bg-accent-strong active:scale-95"
            >
              <Plus className="h-4 w-4" strokeWidth={2.3} />
              Dump
            </Link>
          </div>
        </>
      )}

      {mergePreview ? (
        <MergeCardsDialog
          preview={mergePreview}
          error={mergeError}
          onClose={() => {
            setMergePreview(null);
            setMergeError(null);
          }}
          onConfirm={handleMergeConfirm}
        />
      ) : null}

      <SafetyReplaceDialog
        open={replaceSafetyOpen}
        kind="demo"
        savedAt={safetyUndo?.savedAt ?? null}
        onClose={() => setReplaceSafetyOpen(false)}
        onConfirm={confirmReplaceSafety}
      />
    </div>
  );
}

function StatTile({
  href,
  icon,
  value,
  label,
  accent = false,
}: {
  href: string;
  icon: React.ReactNode;
  value: string;
  label: string;
  accent?: boolean;
}) {
  return (
    <Link
      href={href}
      className="group flex min-w-0 flex-col justify-between rounded-2xl border border-line bg-surface/80 p-3.5 transition hover:border-line-strong hover:bg-surface-2 sm:flex-row sm:items-center sm:gap-3 sm:p-4"
    >
      <div className="min-w-0">
        <p
          className={
            accent
              ? "truncate font-display text-[1.55rem] font-semibold leading-none text-accent sm:text-[1.7rem]"
              : "truncate font-display text-[1.55rem] font-semibold leading-none text-ink sm:text-[1.7rem]"
          }
        >
          {value}
        </p>
        <p className="mt-1.5 truncate text-[11px] font-semibold text-muted sm:text-xs">{label}</p>
      </div>
      <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.04] text-faint transition group-hover:bg-white/[0.07] group-hover:text-ink sm:flex">
        {icon}
      </span>
    </Link>
  );
}

function EmptyToday({ onDemo }: { onDemo: () => void }) {
  return (
    <section className="mt-8 animate-rise overflow-hidden rounded-[2rem] border border-line bg-surface/80 shadow-card">
      <div className="relative p-6 sm:p-10">
        <div
          className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-accent/10 blur-3xl"
          aria-hidden="true"
        />
        <div className="relative">
          <div className="flex items-end gap-1.5" aria-hidden="true">
            <span className="h-3 w-24 rounded-full bg-line-strong" />
            <span className="h-3 w-16 rounded-full bg-line" />
            <span className="h-3 w-8 rounded-full bg-accent/70" />
          </div>
          <h2 className="mt-6 max-w-lg text-balance font-display text-[2rem] font-semibold leading-[1.05] tracking-[-0.025em] text-ink sm:text-[2.6rem]">
            A clear stack. <span className="text-muted">Nice.</span>
          </h2>
          <p className="mt-3 max-w-lg text-pretty text-[15px] leading-relaxed text-muted">
            Dump a bill, a receipt, or a passing thought. Daystack turns the mess into small next steps, sorted so
            the right thing is always on top.
          </p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <Button variant="primary" size="lg" onClick={onDemo} className="w-full sm:w-auto">
              <Sparkles className="h-4 w-4" strokeWidth={2} />
              Load Demo Mode
            </Button>
            <Link
              href="/dump"
              className="inline-flex h-13 w-full items-center justify-center gap-2 rounded-full border border-line bg-surface-2 px-6 text-base font-semibold text-ink transition hover:border-line-strong hover:bg-surface-3 active:scale-[0.97] sm:w-auto"
            >
              <Plus className="h-4 w-4" strokeWidth={2.2} />
              Dump your first note
            </Link>
          </div>
          <ul className="mt-8 grid gap-3 text-sm text-muted sm:grid-cols-3">
            {[
              ["1", "Dump it", "Type, paste, upload a photo, or talk."],
              ["2", "Check the parse", "Edit anything before it saves."],
              ["3", "Do the next thing", "One clear action. Done, snooze, or split."],
            ].map(([number, title, text]) => (
              <li key={number} className="flex gap-3 rounded-2xl border border-line/80 bg-canvas/40 p-3.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/12 text-[11px] font-bold text-accent">
                  {number}
                </span>
                <span>
                  <span className="block font-semibold text-ink">{title}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-faint">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

function Disclosure({
  summary,
  note,
  children,
}: {
  summary: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <details className="group mt-8 rounded-3xl border border-line bg-surface/60 open:bg-surface/80">
      <summary className="flex min-h-14 list-none items-center justify-between gap-3 rounded-3xl px-4 py-4 text-sm font-semibold text-ink marker:hidden sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{summary}</span>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-faint transition-transform group-open:rotate-180"
          strokeWidth={2}
        />
      </summary>
      <div className="px-4 pb-4 sm:px-5">
        <p className="mb-3 text-xs leading-relaxed text-faint">{note}</p>
        <div className="overflow-hidden rounded-2xl border border-line bg-canvas/40">{children}</div>
      </div>
    </details>
  );
}

function CompactRow({ entry }: { entry: ScoredItem }) {
  const { item, reason } = entry;
  return (
    <div className="flex items-center gap-3 border-b border-line/60 px-4 py-3 last:border-b-0">
      <CategoryIcon category={item.category} className="h-9 w-9 rounded-xl" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{item.title}</p>
        <p className="mt-0.5 truncate text-[11px] text-faint">
          {reason.label}
          {item.amount ? ` · ${formatMoney(item.amount)}` : ""}
        </p>
      </div>
    </div>
  );
}
