import type { BillPriceHistory } from "@/lib/bill-price-history";
import { formatMoney } from "@/lib/dates";
import { cn } from "@/lib/utils";

function changeText({ from, difference, percent }: NonNullable<BillPriceHistory["change"]>): string {
  if (difference === 0) return "Same price as last time";
  const size = Math.abs(percent);
  return `${difference > 0 ? "Up" : "Down"} ${formatMoney(Math.abs(difference))} from ${formatMoney(from)} last time${size > 0 ? ` (${size}%)` : ""}`;
}

/** How this bill compares with the last one, and what was paid before. */
export function BillPriceHistoryLine({ history }: { history: BillPriceHistory }) {
  const { change, paid } = history;
  const day = (date: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(date));
  return (
    <details className="mt-1">
      <summary
        className={cn(
          "inline-flex min-h-11 cursor-pointer items-center text-xs font-semibold underline decoration-dotted underline-offset-4",
          change && change.difference > 0 ? "text-warn" : change && change.difference < 0 ? "text-accent" : "text-muted",
        )}
      >
        {change ? changeText(change) : "Price history"}
      </summary>
      <ul aria-label="Paid before" className="space-y-1 pb-1 text-xs text-muted">
        {paid.map((price, index) => (
          <li key={`${price.date}-${index}`} className="flex max-w-56 justify-between gap-4">
            <span>{day(price.date)}</span>
            <span className="font-semibold text-ink">{formatMoney(price.amount)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
