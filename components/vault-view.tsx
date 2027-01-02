"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  MapPin,
  Plus,
  ReceiptText,
  Repeat2,
  Sparkles,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CalendarExportButton } from "@/components/calendar-export-button";
import { SafetyReplaceDialog } from "@/components/safety-replace-dialog";
import { CardEditButton } from "@/components/card-edit-button";
import { RepeatQuickMenu, RepeatSummaryLine } from "@/components/repeat-quick-menu";
import { Modal } from "@/components/ui/modal";
import { FieldLabel, Input, Select } from "@/components/ui/input";
import { useApp } from "@/components/app-provider";
import { useCompletion } from "@/components/use-completion";
import { useToast } from "@/components/ui/toast";
import { useNow } from "@/components/hooks";
import {
  amountOf,
  buildVault,
  buildVaultForecast,
  buildVaultPaidTrend,
  isRenewalText,
  vaultDueTone,
  type VaultForecast,
  type VaultPaidMonth,
} from "@/lib/vault";
import { BillPriceHistoryLine } from "@/components/bill-price-history";
import { billPriceHistory, groupPaidBills, type BillPriceHistory } from "@/lib/bill-price-history";
import { isOverdue } from "@/lib/stack";
import {
  addDays,
  dueLabel,
  formatDueTime,
  formatMoney,
  formatMonthYear,
  formatShortDate,
  fromDateInputValue,
  isSameMonth,
  normalizeDueTime,
  parseIso,
} from "@/lib/dates";
import { REPEAT_CYCLES, REPEAT_LABELS, type Item, type ItemDraft, type RepeatCycle } from "@/lib/types";
import { cn } from "@/lib/utils";

function isRenewal(item: Pick<Item, "title" | "nextAction">): boolean {
  return isRenewalText(`${item.title} ${item.nextAction}`);
}

export function VaultView() {
  const router = useRouter();
  const { items, hydrated, addItems, loadDemo, safetyUndo } = useApp();
  const complete = useCompletion();
  const { toast } = useToast();
  const now = useNow();
  const [addOpen, setAddOpen] = React.useState(false);
  const [replaceSafetyOpen, setReplaceSafetyOpen] = React.useState(false);

  const vault = React.useMemo(() => buildVault(items, now), [items, now]);
  const paidBills = React.useMemo(() => groupPaidBills(items), [items]);
  const monthItems = React.useMemo(
    () =>
      vault.items.filter((item) => {
        const due = parseIso(item.dueAt);
        return Boolean(due && isSameMonth(due, now));
      }),
    [vault.items, now],
  );
  const monthCount = monthItems.length;
  const forecast = React.useMemo(() => buildVaultForecast(items, now), [items, now]);
  const paidTrend = React.useMemo(() => buildVaultPaidTrend(items, now), [items, now]);

  const handlePaid = (item: Item): boolean => {
    const renewal = isRenewal(item);
    const result = complete(item, {
      title: renewal ? "Renewed" : "Paid",
      describe: (done) =>
        done.spawnedId && done.nextDate
          ? `Next one is scheduled for ${formatShortDate(done.nextDate)}.`
          : renewal
            ? "Marked as renewed."
            : "Marked as paid.",
    });
    return result !== null;
  };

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
    toast({ title: "Demo mode loaded", description: `${count} cards are ready, including bills and renewals.`, tone: "success" });
  };

  const confirmReplaceSafety = () => {
    const count = loadDemo({ replaceSafety: true });
    setReplaceSafetyOpen(false);
    if (count >= 0) {
      toast({
        title: "Demo mode loaded",
        description: `${count} cards are ready, including bills and renewals. A safety copy of your previous data is kept for 24 hours.`,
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

  if (!hydrated) return null;

  const isEmpty = vault.items.length === 0 && vault.recent.length === 0;

  return (
    <div className="animate-fade">
      <PageHeader
        eyebrow="Vault"
        title={
          <>
            Bills and renewals<span className="text-accent">, counted down.</span>
          </>
        }
        description="Every bill, renewal, and fee in one calm list. See what is due this month, what is overdue, the next 30 days, and what repeats next."
        actions={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" strokeWidth={2.3} />
              Add bill
            </Button>
            <Link
              href="/dump"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink shadow-[0_16px_40px_-18px_rgba(201,242,107,0.6)] transition hover:bg-accent-strong active:scale-[0.97]"
            >
              <ReceiptText className="h-4 w-4" strokeWidth={2} />
              Dump a bill
            </Link>
          </>
        }
      />

      {isEmpty ? (
        <>
          <VaultEmpty onDemo={handleDemo} onAdd={() => setAddOpen(true)} onDump={() => router.push("/dump")} />
          <VaultForecastSection forecast={forecast} now={now} />
          <VaultPaidTrendSection months={paidTrend} />
        </>
      ) : (
        <>
          <section
            aria-label={`Money due in ${formatMonthYear(now)}`}
            className="relative mt-7 overflow-hidden rounded-[2rem] border border-line bg-surface/85 p-5 shadow-card sm:p-7"
          >
            <div
              className="pointer-events-none absolute -right-16 -top-24 h-60 w-60 rounded-full bg-accent/10 blur-3xl"
              aria-hidden="true"
            />
            <div className="relative grid gap-6 lg:grid-cols-[1.25fr_1fr] lg:items-end lg:gap-8">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-muted">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
                  Due in {formatMonthYear(now)}
                </p>
                <p className="mt-3 break-words font-display text-[3.2rem] font-semibold leading-[0.9] tracking-[-0.04em] text-ink sm:text-[4rem]">
                  {formatMoney(vault.dueThisMonth)}
                </p>
                <p className="mt-3 max-w-md text-sm leading-relaxed text-muted">
                  {monthCount === 0
                    ? "No open bills with a due date fall in this calendar month."
                    : `${monthCount} open ${monthCount === 1 ? "bill counts" : "bills count"} toward this month. Paid and renewed cards drop out right away.`}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-line bg-canvas/45 p-4">
                  <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">Overdue</p>
                  <p
                    className={cn(
                      "mt-2 font-display text-[1.7rem] font-semibold leading-none",
                      vault.overdueCount > 0 ? "text-danger" : "text-ink",
                    )}
                  >
                    {formatMoney(vault.overdueTotal)}
                  </p>
                  <p className="mt-2 text-xs text-muted">
                    {vault.overdueCount === 0
                      ? "Nothing overdue"
                      : `${vault.overdueCount} ${vault.overdueCount === 1 ? "item" : "items"} past due`}
                  </p>
                </div>
                <div className="rounded-2xl border border-line bg-canvas/45 p-4">
                  <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">Next up</p>
                  {vault.nextItem ? (
                    <>
                      <p className="mt-2 truncate text-sm font-bold text-ink" title={vault.nextItem.title}>
                        {vault.nextItem.title}
                      </p>
                      <p className="mt-1.5 text-xs text-muted">
                        {parseIso(vault.nextItem.dueAt)
                          ? dueLabel(parseIso(vault.nextItem.dueAt) as Date, now)
                          : "No due date"}
                        {amountOf(vault.nextItem) > 0 ? ` · ${formatMoney(amountOf(vault.nextItem))}` : ""}
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-sm leading-relaxed text-muted">No upcoming due dates.</p>
                  )}
                </div>
              </div>
            </div>
          </section>

          <VaultForecastSection forecast={forecast} now={now} />

          <section aria-labelledby="vault-list-title" className="mt-9">
            <div className="mb-4">
              <div className="flex items-center gap-2.5">
                <h2 id="vault-list-title" className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.025em] text-ink">
                  Open bills & renewals
                </h2>
                <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-bold leading-none text-muted">
                  {vault.items.length}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-faint sm:text-[13px]">
                Sorted by due date. Mark one as paid or renewed and the next repeat is scheduled for you.
              </p>
            </div>

            {vault.items.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-line-strong bg-surface/40 px-5 py-8 text-center">
                <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-accent/10 text-accent">
                  <Check className="h-5 w-5" strokeWidth={2.2} />
                </span>
                <p className="mt-3 text-sm font-semibold text-ink">Nothing open in the Vault.</p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
                  Add a bill or dump one like “Electric bill $142 due Friday”.
                </p>
                <Button variant="secondary" size="sm" onClick={() => setAddOpen(true)} className="mt-4 h-10 px-4">
                  <Plus className="h-4 w-4" strokeWidth={2.2} />
                  Add bill
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {vault.items.map((item, index) => (
                  <VaultCard key={item.id} item={item} now={now} index={index} priceHistory={billPriceHistory(item, paidBills)} onPaid={() => handlePaid(item)} />
                ))}
              </div>
            )}
          </section>

          {vault.recent.length > 0 ? (
            <section aria-labelledby="vault-recent-title" className="mt-9">
              <div className="mb-3.5">
                <h2 id="vault-recent-title" className="font-display text-xl font-semibold leading-none tracking-[-0.02em] text-ink">
                  Recently closed
                </h2>
                <p className="mt-2 text-xs text-faint">Paid or renewed cards. They no longer count toward this month.</p>
              </div>
              <div className="overflow-hidden rounded-3xl border border-line bg-surface/60">
                {vault.recent.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-3 border-b border-line/60 px-4 py-3.5 last:border-b-0 sm:px-5"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
                      <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{item.title}</p>
                      <p className="mt-0.5 text-[11px] text-faint">
                        {isRenewal(item) ? "Renewed" : "Paid"}
                        {item.completedAt ? ` ${formatShortDate(item.completedAt)}` : ""}
                        {item.repeatCycle !== "none" ? ` · ${REPEAT_LABELS[item.repeatCycle].toLowerCase()}` : ""}
                      </p>
                    </div>
                    <p className="shrink-0 text-sm font-semibold text-muted">
                      {item.amount !== null ? formatMoney(item.amount) : "—"}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <VaultPaidTrendSection months={paidTrend} />
        </>
      )}

      <AddBillDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSubmit={(draft) => {
          const created = addItems([draft], "manual");
          setAddOpen(false);
          if (created.length > 0) {
            toast({
              title: `${draft.title} added to Vault`,
              description:
                draft.dueAt && draft.amount !== null
                  ? `${formatMoney(draft.amount)} ${dueLabel(new Date(draft.dueAt), new Date()).replace(/^Due/, "due")}.`
                  : "It is on the list and sorted by due date.",
              tone: "success",
            });
          }
        }}
      />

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

function VaultForecastSection({ forecast, now }: { forecast: VaultForecast; now: Date }) {
  const maxWeekTotal = Math.max(1, ...forecast.weeks.map((week) => week.total));
  const forecastEnd = addDays(now, 30);
  return (
    <section aria-labelledby="vault-forecast-title" className="mt-9">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2
              id="vault-forecast-title"
              className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.025em] text-ink"
            >
              Next 30 days
            </h2>
            <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-bold leading-none text-muted">
              {forecast.count}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-faint sm:text-[13px]">
            Open bills due from today through {formatShortDate(forecastEnd)}.{" "}
            {forecast.count === 0 ? "Nothing is due in this window." : `${formatMoney(forecast.total)} in total.`}
          </p>
        </div>
        <p className="font-display text-[2rem] font-semibold leading-none tracking-[-0.03em] text-accent sm:text-[2.3rem]">
          {formatMoney(forecast.total)}
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <div className="rounded-3xl border border-line bg-surface/80 p-4 shadow-card sm:p-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-faint">By week</p>
          <ul className="mt-4 grid grid-cols-5 items-end gap-2" aria-label="Forecast by week">
            {forecast.weeks.map((week) => (
              <li
                key={week.index}
                className="flex min-w-0 flex-col items-center gap-1"
                title={`${week.label}: ${formatMoney(week.total)}`}
                aria-label={`${week.label}, ${week.startKey} to ${week.endKey}: ${formatMoney(week.total)}`}
              >
                <span
                  className={cn(
                    "h-4 text-[9.5px] font-bold tabular-nums",
                    week.total > 0 ? "text-ink" : "text-transparent",
                  )}
                >
                  {formatMoney(week.total)}
                </span>
                <span className="flex h-24 w-full items-end rounded-lg bg-white/[0.04] p-0.5">
                  <span
                    className={cn(
                      "w-full rounded-md transition-all",
                      week.total > 0 ? "bg-accent/75" : "bg-transparent",
                    )}
                    style={{
                      height:
                        week.total > 0
                          ? `${Math.max(8, Math.round((week.total / maxWeekTotal) * 100))}%`
                          : "0%",
                    }}
                  />
                </span>
                <span className="text-[10px] font-semibold text-faint">{week.label}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-3xl border border-line bg-surface/80 p-4 shadow-card sm:p-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-faint">
            Bills in the next 30 days
          </p>
          {forecast.items.length === 0 ? (
            <p className="mt-3 rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-4 text-xs leading-relaxed text-muted">
              No bills or renewals are due in the next 30 days.
            </p>
          ) : (
            <ul className="mt-2.5 space-y-1" aria-label="Bills due in the next 30 days">
              {forecast.items.map((bill) => {
                const due = parseIso(bill.dueAt);
                return (
                  <li
                    key={bill.id}
                    className="flex items-center gap-3 border-b border-line/60 py-2.5 last:border-b-0"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm font-semibold text-ink">{bill.title}</span>
                      <span className="mt-0.5 block text-[11px] text-faint">
                        {due ? `${dueLabel(due, now)} · ${formatShortDate(due)}` : bill.dueAt}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">
                      {bill.amount > 0 ? formatMoney(bill.amount) : "No amount"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function VaultPaidTrendSection({ months }: { months: VaultPaidMonth[] }) {
  const maxPaidTotal = Math.max(1, ...months.map((month) => month.total));
  const paidTotal = Math.round(months.reduce((sum, month) => sum + month.total, 0) * 100) / 100;
  return (
    <section aria-labelledby="vault-trend-title" className="mt-9">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="vault-trend-title"
            className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.025em] text-ink"
          >
            Paid over 6 months
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-faint sm:text-[13px]">
            Total paid each month from completed bills and renewals, oldest to newest.
          </p>
        </div>
        <p className="text-sm font-semibold text-muted">
          6-month total{" "}
          <span className="ml-1 font-display text-xl text-ink">{formatMoney(paidTotal)}</span>
        </p>
      </div>
      <div className="rounded-3xl border border-line bg-surface/80 p-4 shadow-card sm:p-5">
        <ul className="grid grid-cols-6 items-end gap-2" aria-label="Total paid per month for the last six months">
          {months.map((month) => (
            <li
              key={month.key}
              className="flex min-w-0 flex-col items-center gap-1"
              title={`${month.label} ${month.year}: ${formatMoney(month.total)}`}
              aria-label={`${month.label} ${month.year}: ${formatMoney(month.total)}`}
            >
              <span
                className={cn(
                  "h-4 text-[9.5px] font-bold tabular-nums",
                  month.total > 0 ? "text-ink" : "text-faint/70",
                )}
              >
                {month.total > 0 ? formatMoney(month.total) : "$0"}
              </span>
              <span className="flex h-24 w-full items-end rounded-lg bg-white/[0.04] p-0.5">
                <span
                  className={cn(
                    "w-full rounded-md transition-all",
                    month.total > 0 ? "bg-accent/50" : "bg-transparent",
                  )}
                  style={{
                    height:
                      month.total > 0
                        ? `${Math.max(8, Math.round((month.total / maxPaidTotal) * 100))}%`
                        : "0%",
                  }}
                />
              </span>
              <span className="text-[10px] font-semibold text-faint">{month.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function VaultCard({
  item,
  now,
  index,
  priceHistory = null,
  onPaid,
}: {
  item: Item;
  now: Date;
  index: number;
  priceHistory?: BillPriceHistory | null;
  onPaid: () => boolean;
}) {
  const [leaving, setLeaving] = React.useState(false);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const due = parseIso(item.dueAt);
  const dueTimeText = due ? formatDueTime(item.dueTime) : null;
  const overdue = isOverdue(item, now);
  const tone = vaultDueTone(item, now);
  const renewal = isRenewal(item);

  const handleClick = () => {
    if (leaving) return;
    setLeaving(true);
    timeoutRef.current = setTimeout(() => {
      const changed = onPaid();
      // If the item was already closed elsewhere, bring the card back instead of
      // leaving it invisible and disabled.
      if (!changed) setLeaving(false);
    }, 170);
  };

  return (
    <article
      style={{ animationDelay: `${Math.min(index, 6) * 45}ms` }}
      className={cn(
        "group animate-rise rounded-3xl border bg-surface/85 p-4 shadow-card transition-all duration-300 hover:border-line-strong hover:bg-surface-2/70 sm:p-5",
        overdue ? "border-danger/25" : "border-line",
        leaving && "pointer-events-none translate-y-2 scale-[0.985] opacity-0",
      )}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
        <div className="flex min-w-0 flex-1 items-start gap-3.5">
          <span
            className={cn(
              "mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/[0.06]",
              overdue ? "bg-danger/10 text-danger" : "bg-white/[0.045] text-ink",
            )}
          >
            {renewal ? (
              <Repeat2 className="h-[19px] w-[19px]" strokeWidth={1.8} />
            ) : (
              <ReceiptText className="h-[19px] w-[19px]" strokeWidth={1.8} />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.17em] text-faint">
                {renewal ? "Renewal" : "Bill"}
              </span>
              {due ? (
                <Badge tone={tone} size="sm">
                  {dueLabel(due, now)}
                </Badge>
              ) : (
                <Badge tone="neutral" size="sm">
                  No due date
                </Badge>
              )}
              {overdue && !due ? null : overdue ? (
                <Badge tone="danger" size="sm">
                  Needs attention
                </Badge>
              ) : null}
            </div>
            <h3 className="mt-1.5 break-words text-[1.08rem] font-bold leading-snug tracking-[-0.01em] text-ink sm:text-[1.2rem]">
              {item.title}
            </h3>
            <p className="mt-1 break-words text-[13.5px] leading-relaxed text-muted sm:text-sm">{item.nextAction}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Repeat2 className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
                {REPEAT_LABELS[item.repeatCycle]}
              </span>
              {due ? (
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5",
                    tone === "danger" && "text-danger",
                    tone === "warn" && "text-warn",
                  )}
                >
                  <CalendarDays className="h-3.5 w-3.5 opacity-70" strokeWidth={1.9} />
                  {formatShortDate(due)}{dueTimeText ? ` · ${dueTimeText}` : ""}
                </span>
              ) : null}
              {item.locationHint ? (
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-faint" strokeWidth={1.9} />
                  <span className="break-words">{item.locationHint}</span>
                </span>
              ) : null}
            </div>
            <RepeatSummaryLine item={item} now={now} className="mt-2" />
            {priceHistory ? <BillPriceHistoryLine history={priceHistory} /> : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/60 pt-3.5 sm:flex-col sm:flex-nowrap sm:items-end sm:justify-center sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
          <p className="font-display text-[1.7rem] font-semibold leading-none tracking-[-0.02em] text-ink sm:text-[1.9rem]">
            {item.amount !== null ? formatMoney(item.amount) : <span className="text-base font-sans font-semibold text-faint">No amount</span>}
          </p>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <RepeatQuickMenu item={item} now={now} />
            <CardEditButton item={item} />
            <CalendarExportButton
              items={[]}
              scope={{ kind: "card", item }}
              now={now}
              iconOnly
              ariaLabel={`Download calendar file for ${item.title}`}
              title="Download .ics for this bill"
              variant="ghost"
              size="sm"
              className="h-11 w-11 shrink-0 px-0"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={handleClick}
              disabled={leaving}
              className="h-11 shrink-0 border-accent/25 bg-accent/[0.08] px-3.5 text-[13px] text-accent hover:border-accent/40 hover:bg-accent/[0.14]"
            >
              <Check className="h-4 w-4" strokeWidth={2.4} />
              {renewal ? "Mark renewed" : "Mark paid"}
            </Button>
          </div>
        </div>
      </div>
    </article>
  );
}

function AddBillDialog({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (draft: ItemDraft) => void;
}) {
  const [title, setTitle] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [due, setDue] = React.useState("");
  const [dueTime, setDueTime] = React.useState("");
  const [repeat, setRepeat] = React.useState<RepeatCycle>("monthly");
  const [nextAction, setNextAction] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const reset = () => {
    setTitle("");
    setAmount("");
    setDue("");
    setDueTime("");
    setRepeat("monthly");
    setNextAction("");
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.replace(/\s+/g, " ").trim();
    if (!cleanTitle) {
      setError("Give this bill or renewal a name.");
      return;
    }
    const parsedAmount = amount.trim() === "" ? null : Number(amount);
    if (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) {
      setError("Amount must be a positive number or left blank.");
      return;
    }
    const dueDate = due ? fromDateInputValue(due) : null;
    const lower = cleanTitle.toLowerCase();
    const isRenewalTitle = isRenewalText(cleanTitle);
    const cleanAction = nextAction.replace(/\s+/g, " ").trim();
    const action =
      cleanAction ||
      (isRenewalTitle
        ? /^renew\b/.test(lower)
          ? cleanTitle
          : `Renew ${lower}`
        : /^pay\b/.test(lower)
          ? cleanTitle
          : `Pay ${lower}`);
    const draft: ItemDraft = {
      title: cleanTitle.slice(0, 80),
      category: "Money",
      nextAction: action.slice(0, 160),
      dueAt: dueDate ? dueDate.toISOString() : null,
      dueTime: dueDate ? normalizeDueTime(dueTime) : null,
      expiresAt: null,
      amount: parsedAmount === null ? null : Math.round(parsedAmount * 100) / 100,
      effortMins: isRenewalTitle ? 15 : 4,
      locationHint: null,
      repeatCycle: repeat,
      quantity: 1,
      confidence: 1,
    };
    reset();
    onSubmit(draft);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Add a bill or renewal"
      description="Add the amount and due date to see it in this month’s total. Pick a repeat cycle and the next one schedules itself."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="add-bill-form" variant="primary">
            <Plus className="h-4 w-4" strokeWidth={2.3} />
            Add to Vault
          </Button>
        </>
      }
    >
      <form id="add-bill-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <FieldLabel htmlFor="bill-title">Name</FieldLabel>
          <Input
            id="bill-title"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setError(null);
            }}
            placeholder="e.g. Water bill"
            maxLength={80}
            autoFocus
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor="bill-amount">Amount in USD</FieldLabel>
            <Input
              id="bill-amount"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setError(null);
              }}
              placeholder="e.g. 142"
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="bill-due">Due date</FieldLabel>
            <Input id="bill-due" type="date" value={due} onChange={(event) => setDue(event.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor="bill-due-time">Due time (optional)</FieldLabel>
            <Input
              id="bill-due-time"
              type="time"
              value={dueTime}
              onChange={(event) => setDueTime(event.target.value)}
              disabled={!due}
            />
            <p className="mt-1 text-[11px] text-faint">
              {due ? "Sets the calendar event time and alarm." : "Pick a due date first."}
            </p>
          </div>
        </div>
        <div>
          <FieldLabel htmlFor="bill-repeat">Repeats</FieldLabel>
          <Select
            id="bill-repeat"
            value={repeat}
            onChange={(event) => setRepeat(event.target.value as RepeatCycle)}
          >
            {REPEAT_CYCLES.map((cycle) => (
              <option key={cycle} value={cycle}>
                {REPEAT_LABELS[cycle]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <FieldLabel htmlFor="bill-action">Next action (optional)</FieldLabel>
          <Input
            id="bill-action"
            value={nextAction}
            onChange={(event) => setNextAction(event.target.value)}
            placeholder="We will write one for you if left blank"
            maxLength={160}
          />
        </div>
        {error ? (
          <p role="alert" className="rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs font-semibold text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function VaultEmpty({
  onDemo,
  onAdd,
  onDump,
}: {
  onDemo: () => void;
  onAdd: () => void;
  onDump: () => void;
}) {
  return (
    <section className="mt-8 animate-rise rounded-[2rem] border border-line bg-surface/80 p-6 text-center shadow-card sm:p-10">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface-2 text-accent">
        <Wallet className="h-6 w-6" strokeWidth={1.8} />
      </span>
      <h2 className="mt-4 text-balance font-display text-[1.9rem] font-semibold leading-tight tracking-[-0.025em] text-ink sm:text-4xl">
        No bills hiding in the drawer.
      </h2>
      <p className="mx-auto mt-2.5 max-w-md text-pretty text-sm leading-relaxed text-muted">
        Add a bill or renewal, or dump one in plain words. Daystack tracks the countdown, repeats the cycle, and adds
        up what is due this month.
      </p>
      <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
        <Button variant="primary" size="lg" onClick={onDemo}>
          <Sparkles className="h-4 w-4" strokeWidth={2} />
          Load Demo Mode
        </Button>
        <Button variant="secondary" size="lg" onClick={onAdd}>
          <Plus className="h-4 w-4" strokeWidth={2.2} />
          Add a bill
        </Button>
      </div>
      <button
        type="button"
        onClick={onDump}
        className="mt-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-muted underline-offset-4 transition hover:text-ink hover:underline"
      >
        Or dump “Electric bill $142 due Friday”
      </button>
    </section>
  );
}
