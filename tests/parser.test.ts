import { describe, expect, it } from "vitest";
import {
  DUMP_EXAMPLES,
  GROCERY_RECEIPT_TEXT,
  mockParseDump,
  normalizeDraft,
  parseOutcomeFromUnknown,
} from "@/lib/parser";
import type { ItemDraft } from "@/lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0); // Wednesday, December 23, 2026, 9:00 local time

function parse(text: string): ItemDraft[] {
  return mockParseDump({ text }, NOW);
}

function weekdayOf(iso: string | null): number {
  return iso ? new Date(iso).getDay() : -1;
}

function dayDiff(iso: string | null): number {
  if (!iso) return Number.NaN;
  const target = new Date(iso);
  const a = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
  const b = Date.UTC(NOW.getFullYear(), NOW.getMonth(), NOW.getDate());
  return Math.round((a - b) / 86_400_000);
}

describe("mock parser: the four dump examples", () => {
  it("parses the grocery receipt into four food items and ignores the total", () => {
    const items = parse(GROCERY_RECEIPT_TEXT);
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.title)).toEqual(["Milk", "Eggs", "Chicken breast", "Spinach"]);
    expect(items.every((item) => item.category === "Food")).toBe(true);

    const milk = items[0];
    expect(milk.amount).toBe(4.5);
    expect(milk.quantity).toBe(1);
    expect(milk.unit).toBe("L");
    expect(dayDiff(milk.expiresAt)).toBe(1);
    expect(milk.lowStockThreshold).toBe(1);

    const eggs = items[1];
    expect(eggs.quantity).toBe(6);
    expect(dayDiff(eggs.expiresAt)).toBe(3);

    const chicken = items[2];
    expect(chicken.amount).toBe(9.8);
    expect(chicken.quantity).toBe(1);
    expect(chicken.unit).toBe("pack");
    expect(dayDiff(chicken.expiresAt)).toBe(0);

    const spinach = items[3];
    expect(dayDiff(spinach.expiresAt)).toBe(2);
    expect(items.some((item) => /total/i.test(item.title))).toBe(false);
    expect(items.every((item) => item.dueAt === null)).toBe(true);
  });

  it("parses the electric bill: Money, $142, due Friday, monthly", () => {
    const [bill] = parse("Electric bill $142 due Friday");
    expect(bill.category).toBe("Money");
    expect(bill.title).toBe("Electric bill");
    expect(bill.amount).toBe(142);
    expect(weekdayOf(bill.dueAt)).toBe(5);
    expect(dayDiff(bill.dueAt)).toBe(2);
    expect(bill.expiresAt).toBeNull();
    expect(bill.repeatCycle).toBe("monthly");
    expect(bill.nextAction.toLowerCase()).toContain("pay");
    expect(bill.effortMins).toBeLessThanOrEqual(5);
  });

  it("parses the furnace filter errand with the Home Depot location", () => {
    const [errand] = parse("Buy furnace filter at Home Depot");
    expect(errand.category).toBe("Errand");
    expect(errand.locationHint).toBe("Home Depot");
    expect(errand.title).toBe("Furnace filter");
    expect(errand.nextAction).toBe("Buy furnace filter at Home Depot");
    expect(errand.repeatCycle).toBe("quarterly");
    expect(errand.amount).toBeNull();
    expect(errand.effortMins).toBeGreaterThanOrEqual(15);
  });

  it("parses the car registration renewal: Money, $89, next Tuesday, yearly", () => {
    const [renewal] = parse("Car registration $89 renews next Tuesday");
    expect(renewal.category).toBe("Money");
    expect(renewal.title).toBe("Car registration");
    expect(renewal.amount).toBe(89);
    expect(weekdayOf(renewal.dueAt)).toBe(2);
    // Wednesday Dec 23 -> next Tuesday is Dec 29 (the Tuesday of next week).
    expect(dayDiff(renewal.dueAt)).toBe(6);
    expect(renewal.expiresAt).toBeNull();
    expect(renewal.repeatCycle).toBe("yearly");
    expect(renewal.nextAction.toLowerCase()).toContain("renew");
  });

  it("every example is tappable and yields at least one valid draft", () => {
    expect(DUMP_EXAMPLES).toHaveLength(4);
    for (const example of DUMP_EXAMPLES) {
      const items = parse(example.text);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.title.length).toBeGreaterThan(1);
        expect(item.nextAction.length).toBeGreaterThan(2);
        expect(item.confidence).toBeGreaterThan(0.5);
        expect(item.confidence).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("mock parser: everyday phrases", () => {
  it("detects tomorrow, expiry cues, and Food category", () => {
    const [milk] = parse("Milk expires tomorrow");
    expect(milk.category).toBe("Food");
    expect(milk.title).toBe("Milk");
    expect(dayDiff(milk.expiresAt)).toBe(1);
    expect(milk.nextAction.toLowerCase()).toContain("milk");
    expect(milk.repeatCycle).toBe("none");
  });

  it("handles dollars in words and in N days expiry", () => {
    const [bill] = parse("Internet bill 65 dollars due in 2 days");
    expect(bill.category).toBe("Money");
    expect(bill.amount).toBe(65);
    expect(dayDiff(bill.dueAt)).toBe(2);
    expect(bill.title).toBe("Internet bill");
  });

  it("handles reply-to requests as People", () => {
    const [item] = parse("Reply to landlord about the sink");
    expect(item.category).toBe("People");
    expect(item.title).toBe("Reply to landlord");
    expect(item.nextAction).toBe("Reply to landlord about the sink");
    expect(item.effortMins).toBe(5);
  });

  it("handles water plants as a weekly 2 minute Home task", () => {
    const [item] = parse("Water plants");
    expect(item.category).toBe("Home");
    expect(item.title).toBe("Water plants");
    expect(item.nextAction).toBe("Water the plants");
    expect(item.effortMins).toBe(2);
    expect(item.repeatCycle).toBe("weekly");
  });

  it("handles food purchase with a store hint", () => {
    const [item] = parse("Pick up milk at Target tomorrow");
    expect(item.category).toBe("Food");
    expect(item.title).toBe("Milk");
    expect(item.locationHint).toBe("Target");
    expect(item.nextAction).toBe("Pick up milk at Target");
    expect(dayDiff(item.expiresAt)).toBe(1);
  });

  it("handles month/day dates and rolls past dates into next year", () => {
    const [item] = parse("Pay car insurance Jan 5");
    expect(item.category).toBe("Money");
    expect(weekdayOf(item.dueAt)).not.toBe(-1);
    expect(new Date(item.dueAt as string).getMonth()).toBe(0);
    expect(new Date(item.dueAt as string).getDate()).toBe(5);
    expect(new Date(item.dueAt as string).getFullYear()).toBe(2027);
  });

  it("understands plain weekdays and today", () => {
    const [friday] = parse("Dentist appointment Friday");
    expect(weekdayOf(friday.dueAt)).toBe(5);
    const [tonight] = parse("Cook chicken tonight");
    expect(dayDiff(tonight.expiresAt)).toBe(0);
  });

  it("splits newline and sentence-separated dumps", () => {
    const items = parse("Electric bill $142 due Friday.\nCall mom tomorrow.\nBuy stamps at the post office");
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.category)).toEqual(["Money", "People", "Errand"]);
    expect(items[2].locationHint).toBe("Post Office");
  });

  it("returns sample receipt items for an image when no AI key is available", () => {
    const items = mockParseDump({ imageDataUrl: "data:image/png;base64,AAAA" }, NOW);
    expect(items).toHaveLength(4);
    expect(items.every((item) => item.category === "Food")).toBe(true);
  });

  it("never throws on odd input and always produces a usable fallback", () => {
    const [item] = parse("asdf qwer");
    expect(item.category).toBe("Other");
    expect(item.title.length).toBeGreaterThan(0);
    expect(mockParseDump({}, NOW)).toEqual([]);
  });

  it("sets confidence within range and strips missing values safely", () => {
    const [bill] = parse("Electric bill $142 due Friday");
    expect(bill.confidence).toBeGreaterThan(0.8);
    expect(bill.confidence).toBeLessThanOrEqual(0.96);
  });
});

describe("mock parser: word boundaries, compound lines, and more date forms", () => {
  it("does not corrupt words that start with weekday abbreviations", () => {
    const [rent] = parse("Pay monthly rent");
    expect(rent.title).toBe("Monthly rent");
    expect(rent.nextAction).toBe("Pay monthly rent");
    expect(rent.repeatCycle).toBe("monthly");
    expect(rent.dueAt).toBeNull();
    expect(rent.expiresAt).toBeNull();

    const [passport] = parse("Renew passport next month");
    expect(passport.title).toBe("Passport");
    expect(passport.title).not.toContain("th");
    expect(new Date(passport.dueAt as string).getMonth()).toBe(0);
    expect(new Date(passport.dueAt as string).getDate()).toBe(23);
    expect(new Date(passport.dueAt as string).getFullYear()).toBe(2027);

    const [seeds] = parse("Buy sunflower seeds");
    expect(seeds.title).toBe("Sunflower seeds");
    expect(seeds.dueAt).toBeNull();
    expect(seeds.expiresAt).toBeNull();

    const [friedRice] = parse("Eat fried rice");
    expect(friedRice.title).toBe("Eat fried rice");
    expect(friedRice.nextAction).toBe("Eat fried rice");
    expect(friedRice.dueAt).toBeNull();
    expect(friedRice.expiresAt).toBeNull();

    const [sunscreen] = parse("Buy sunscreen");
    expect(sunscreen.title).toBe("Sunscreen");
    expect(sunscreen.dueAt).toBeNull();
    expect(sunscreen.expiresAt).toBeNull();
  });

  it("resolves next week, in a week, and ordinal dates", () => {
    const [week] = parse("Pay bills next week");
    expect(week.category).toBe("Money");
    expect(week.title).toBe("Bills");
    expect(dayDiff(week.dueAt)).toBe(7);

    const [mom] = parse("Call mom in a week");
    expect(mom.category).toBe("People");
    expect(dayDiff(mom.dueAt)).toBe(7);

    const [rent] = parse("Rent $1250 due on the 1st");
    expect(rent.category).toBe("Money");
    expect(rent.title).toBe("Rent");
    expect(rent.nextAction).toBe("Pay rent");
    expect(rent.amount).toBe(1250);
    expect(rent.repeatCycle).toBe("monthly");
    const due = new Date(rent.dueAt as string);
    expect(due.getFullYear()).toBe(2027);
    expect(due.getMonth()).toBe(0);
    expect(due.getDate()).toBe(1);
  });

  it("keeps the user's action verb on money tasks like taxes", () => {
    const [tax] = parse("Submit tax form by April 15");
    expect(tax.category).toBe("Money");
    expect(tax.title).toBe("Submit tax form");
    expect(tax.nextAction).toBe("Submit tax form");
    const due = new Date(tax.dueAt as string);
    expect(due.getFullYear()).toBe(2027);
    expect(due.getMonth()).toBe(3);
    expect(due.getDate()).toBe(15);
  });

  it("splits comma or and clauses only when every clause is a dated or priced item", () => {
    const items = parse("Eggs expire Friday, bread expires Saturday");
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.title)).toEqual(["Eggs", "Bread"]);
    expect(items.map((item) => item.category)).toEqual(["Food", "Food"]);
    expect(dayDiff(items[0].expiresAt)).toBe(2);
    expect(dayDiff(items[1].expiresAt)).toBe(3);
    expect(items.every((item) => item.dueAt === null)).toBe(true);

    const bills = parse("Electric bill $142 due Friday and car registration $89 renews next Tuesday");
    expect(bills).toHaveLength(2);
    expect(bills[0].title).toBe("Electric bill");
    expect(bills[1].title).toBe("Car registration");

    const groceries = parse("Buy milk, eggs, and bread");
    expect(groceries).toHaveLength(1);
    expect(groceries[0].category).toBe("Food");
  });
});

describe("normalization and outcome validation", () => {
  it("clamps bad AI values and accepts string numbers", () => {
    const draft = normalizeDraft({
      title: "  Rent  ",
      category: "Money",
      nextAction: "",
      dueAt: "not-a-date",
      expiresAt: null,
      amount: "1250.50",
      effortMins: 0,
      locationHint: " ",
      repeatCycle: "monthly",
      quantity: "1",
      confidence: 3,
      unit: null,
      lowStockThreshold: null,
      estimatedValue: null,
    });
    expect(draft).not.toBeNull();
    expect(draft?.title).toBe("Rent");
    expect(draft?.amount).toBe(1250.5);
    expect(draft?.effortMins).toBe(1);
    expect(draft?.confidence).toBe(1);
    expect(draft?.dueAt).toBeNull();
    expect(draft?.nextAction.length).toBeGreaterThan(0);
  });

  it("rejects unknown categories and empty titles", () => {
    expect(normalizeDraft({ title: "Hi", category: "Spaceship" })).toBeNull();
    expect(normalizeDraft({ title: "   ", category: "Other" })).toBeNull();
  });

  it("validates server outcomes", () => {
    const outcome = parseOutcomeFromUnknown({
      engine: "ai",
      items: [
        {
          title: "Milk",
          category: "Food",
          nextAction: "Use milk",
          dueAt: null,
          expiresAt: null,
          amount: 4.5,
          effortMins: 5,
          locationHint: null,
          repeatCycle: "none",
          quantity: 1,
          confidence: 0.9,
        },
      ],
    });
    expect(outcome?.engine).toBe("ai");
    expect(outcome?.items).toHaveLength(1);
    expect(parseOutcomeFromUnknown({ nope: true })).toBeNull();
  });
});
