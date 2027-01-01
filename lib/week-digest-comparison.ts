import type { WeekDigest } from "./week-digest";
import type { WeekDigestArchiveEntry } from "./week-digest-archive";

export type WeekDigestComparisonDirection = "up" | "down" | "same";

export interface WeekDigestCountComparison {
  label: string;
  current: number;
  saved: number;
  direction: WeekDigestComparisonDirection;
  difference: string;
}

export interface WeekDigestSavingsComparison {
  label: string;
  current: string;
  saved: string;
  direction: WeekDigestComparisonDirection;
  difference: string;
}

export interface WeekDigestComparisonResult {
  counts: WeekDigestCountComparison[];
  /** Null when either digest has no weekly cooked count, such as an older saved one. */
  cooked: WeekDigestCountComparison | null;
  savings: WeekDigestSavingsComparison;
}

function direction(difference: number | bigint): WeekDigestComparisonDirection {
  return difference > 0 ? "up" : difference < 0 ? "down" : "same";
}

function countComparison(label: string, current: number, saved: number): WeekDigestCountComparison {
  const difference = current - saved;
  return { label, current, saved, direction: direction(difference), difference: String(Math.abs(difference)) };
}

// Work in decimal integers to avoid binary floating-point subtraction artifacts.
function decimalParts(value: number): { digits: bigint; scale: number } {
  const [coefficient, exponentText] = value.toString().toLowerCase().split("e");
  const exponent = Number(exponentText ?? 0);
  const negative = coefficient.startsWith("-");
  const unsigned = negative ? coefficient.slice(1) : coefficient;
  const [whole, fraction = ""] = unsigned.split(".");
  let digits = BigInt(`${whole}${fraction}`);
  let scale = fraction.length - exponent;
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { digits: negative ? -digits : digits, scale };
}

function formatDollars(value: bigint, scale: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(scale + 1, "0");
  const whole = scale ? digits.slice(0, -scale) : digits;
  let fraction = scale ? digits.slice(-scale) : "";
  while (fraction.length > 2 && fraction.endsWith("0")) fraction = fraction.slice(0, -1);
  fraction = fraction.padEnd(2, "0");
  return `${negative ? "-" : ""}$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
}

/** Compare the current digest with one saved snapshot, using the saved digest as the baseline. */
export function buildWeekDigestComparison(current: WeekDigest, saved: WeekDigestArchiveEntry): WeekDigestComparisonResult {
  const prior = saved.digest;
  const currentSavings = decimalParts(current.savings);
  const savedSavings = decimalParts(prior.savings);
  const scale = Math.max(currentSavings.scale, savedSavings.scale, 2);
  const currentValue = currentSavings.digits * 10n ** BigInt(scale - currentSavings.scale);
  const savedValue = savedSavings.digits * 10n ** BigInt(scale - savedSavings.scale);
  const difference = currentValue - savedValue;

  const currentCooked = current.weekPlan?.cookedRowsThisWeek;
  const savedCooked = prior.weekPlan?.cookedRowsThisWeek;

  return {
    cooked: currentCooked !== undefined && savedCooked !== undefined
      ? countComparison("Cooked food rows", currentCooked, savedCooked)
      : null,
    counts: [
      countComparison("Overdue", current.counts.overdue, prior.counts.overdue),
      countComparison("Due this week", current.counts.dueThisWeek, prior.counts.dueThisWeek),
      countComparison("Loops closed", current.counts.loopsClosed, prior.counts.loopsClosed),
      countComparison("Moves", current.counts.moveLog, prior.counts.moveLog),
    ],
    savings: {
      label: "Food saved",
      current: formatDollars(currentValue, scale),
      saved: formatDollars(savedValue, scale),
      direction: direction(difference),
      difference: formatDollars(difference < 0n ? -difference : difference, scale),
    },
  };
}
