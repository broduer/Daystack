import type { Item, ItemDraft } from "./types";
import {
  addDays,
  endOfDay,
  nextWeekday,
  startOfWeek,
  weekdayNextWeek,
} from "./dates";

export const SEED_IDS = {
  milk: "seed-milk",
  eggs: "seed-eggs",
  chicken: "seed-chicken",
  electric: "seed-electric",
  registration: "seed-registration",
  filter: "seed-filter",
  landlord: "seed-landlord",
  plants: "seed-plants",
  doneRice: "seed-done-rice",
  doneYogurt: "seed-done-yogurt",
  doneLibrary: "seed-done-library",
} as const;

function earlierThisWeek(now: Date, slot: number): Date {
  const start = startOfWeek(now).getTime();
  const elapsed = Math.max(60_000, now.getTime() - start);
  const step = elapsed / 5;
  return new Date(start + step * (slot + 1));
}

/** Creates the realistic demo stack relative to the current time, so countdowns always make sense. */
export function createSeedItems(now: Date = new Date()): Item[] {
  const createdAt = now.toISOString();

  const open = (draft: ItemDraft, extra: Partial<Item> = {}): Item => ({
    id: "",
    ...draft,
    status: "open",
    source: "demo",
    createdAt,
    completedAt: null,
    snoozedUntil: null,
    ...extra,
  });

  const done = (
    draft: ItemDraft,
    completedAt: Date,
    extra: Partial<Item> = {},
  ): Item => ({
    id: "",
    ...draft,
    status: "done",
    source: "demo",
    createdAt: startOfWeek(now).toISOString(),
    completedAt: completedAt.toISOString(),
    snoozedUntil: null,
    ...extra,
  });

  const friday = endOfDay(nextWeekday(now, 5));
  const tuesday = endOfDay(weekdayNextWeek(now, 2));
  const olderOne = earlierThisWeek(now, 0);
  const olderTwo = earlierThisWeek(now, 1);
  const olderThree = earlierThisWeek(now, 2);

  return [
    open(
      {
        title: "Milk",
        category: "Food",
        nextAction: "Use it or freeze it before tomorrow night",
        dueAt: null,
        expiresAt: endOfDay(addDays(now, 1)).toISOString(),
        amount: 4.5,
        effortMins: 5,
        locationHint: "Fridge",
        repeatCycle: "none",
        quantity: 1,
        confidence: 1,
        unit: "L",
        lowStockThreshold: 1,
        estimatedValue: 4.5,
      },
      { id: SEED_IDS.milk },
    ),
    open(
      {
        title: "Eggs",
        category: "Food",
        nextAction: "Make eggs part of breakfast this week",
        dueAt: null,
        expiresAt: endOfDay(addDays(now, 3)).toISOString(),
        amount: 5.2,
        effortMins: 10,
        locationHint: "Fridge",
        repeatCycle: "none",
        quantity: 6,
        confidence: 1,
        unit: "eggs",
        lowStockThreshold: 2,
        estimatedValue: 5.2,
      },
      { id: SEED_IDS.eggs },
    ),
    open(
      {
        title: "Chicken",
        category: "Food",
        nextAction: "Cook it for dinner tonight",
        dueAt: null,
        expiresAt: endOfDay(now).toISOString(),
        amount: 9.8,
        effortMins: 25,
        locationHint: "Fridge",
        repeatCycle: "none",
        quantity: 1,
        confidence: 1,
        unit: "pack",
        lowStockThreshold: 0,
        estimatedValue: 9.8,
      },
      { id: SEED_IDS.chicken },
    ),
    open(
      {
        title: "Electric bill",
        category: "Money",
        nextAction: "Pay the electric bill",
        dueAt: friday.toISOString(),
        expiresAt: null,
        amount: 142,
        effortMins: 3,
        locationHint: "Online",
        repeatCycle: "monthly",
        quantity: 1,
        confidence: 1,
      },
      { id: SEED_IDS.electric },
    ),
    open(
      {
        title: "Car registration",
        category: "Money",
        nextAction: "Renew car registration online",
        dueAt: tuesday.toISOString(),
        expiresAt: null,
        amount: 89,
        effortMins: 15,
        locationHint: "Online",
        repeatCycle: "yearly",
        quantity: 1,
        confidence: 1,
      },
      { id: SEED_IDS.registration },
    ),
    open(
      {
        title: "Buy furnace filter",
        category: "Errand",
        nextAction: "Pick up a furnace filter at Home Depot",
        dueAt: null,
        expiresAt: null,
        amount: 24,
        effortMins: 20,
        locationHint: "Home Depot",
        repeatCycle: "quarterly",
        quantity: 1,
        confidence: 1,
      },
      { id: SEED_IDS.filter },
    ),
    open(
      {
        title: "Reply to landlord about sink",
        category: "People",
        nextAction: "Send the landlord a photo of the slow sink drain",
        dueAt: null,
        expiresAt: null,
        amount: null,
        effortMins: 5,
        locationHint: null,
        repeatCycle: "none",
        quantity: 1,
        confidence: 1,
      },
      { id: SEED_IDS.landlord },
    ),
    open(
      {
        title: "Water plants",
        category: "Home",
        nextAction: "Water the plants by the window",
        dueAt: null,
        expiresAt: null,
        amount: null,
        effortMins: 2,
        locationHint: "Home",
        repeatCycle: "weekly",
        quantity: 1,
        confidence: 1,
      },
      { id: SEED_IDS.plants },
    ),
    done(
      {
        title: "Use leftover rice",
        category: "Food",
        nextAction: "Fried rice with the leftover rice",
        dueAt: null,
        expiresAt: addDays(olderOne, 1).toISOString(),
        amount: 3.2,
        effortMins: 10,
        locationHint: "Fridge",
        repeatCycle: "none",
        quantity: 1,
        confidence: 1,
        unit: "portion",
        lowStockThreshold: 0,
        estimatedValue: 3.2,
      },
      olderOne,
      { id: SEED_IDS.doneRice },
    ),
    done(
      {
        title: "Finish opened yogurt",
        category: "Food",
        nextAction: "Add the yogurt to a smoothie or bowl",
        dueAt: null,
        expiresAt: addDays(olderTwo, 1).toISOString(),
        amount: 2.4,
        effortMins: 5,
        locationHint: "Fridge",
        repeatCycle: "none",
        quantity: 1,
        confidence: 1,
        unit: "tub",
        lowStockThreshold: 0,
        estimatedValue: 2.4,
      },
      olderTwo,
      { id: SEED_IDS.doneYogurt },
    ),
    done(
      {
        title: "Return library books",
        category: "Errand",
        nextAction: "Drop the books in the library return slot",
        dueAt: null,
        expiresAt: null,
        amount: null,
        effortMins: 15,
        locationHint: "Library",
        repeatCycle: "none",
        quantity: 1,
        confidence: 1,
      },
      olderThree,
      { id: SEED_IDS.doneLibrary },
    ),
  ];
}
