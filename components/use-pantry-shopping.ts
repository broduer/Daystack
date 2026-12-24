"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import {
  quantityLabel,
  shoppingListText,
  suggestedRestockExpiry,
  type ShoppingItem,
} from "@/lib/pantry";
import { buildPantryOffer, buildShoppingRows, type PantryOffer } from "@/lib/shopping";
import type { ShoppingTripCompleted, ShoppingTripEntryInput } from "@/lib/pantry-actions";
import { formatShortDate, fromDateInputValue, parseIso, toDateInputValue } from "@/lib/dates";

export interface PantryOfferView {
  entry: ShoppingItem;
  offer: PantryOffer;
}

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the legacy path below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Shopping list panel state and actions: copy, row marks with Undo, Pantry
 * offers, and trip mode with one shared Undo token.
 */
export function usePantryShopping(now: Date) {
  const {
    items,
    restockState,
    shoppingState,
    gotShoppingItem,
    markShoppingNotFound,
    clearShoppingNotFound,
    moveShoppingToNextWeek,
    undoShoppingChange,
    addShoppingItemToPantry,
    dismissShoppingOffer,
    completeShoppingTrip,
    undoShoppingTrip,
  } = useApp();
  const { toast } = useToast();
  const [copied, setCopied] = React.useState(false);
  const [tripMode, setTripMode] = React.useState(false);
  const [tickExpiries, setTickExpiries] = React.useState<Record<string, string>>({});
  const [tripSummary, setTripSummary] = React.useState<ShoppingTripCompleted | null>(null);

  const view = React.useMemo(
    () => buildShoppingRows(items, now, restockState, shoppingState),
    [items, now, restockState, shoppingState],
  );
  const shopping = view.list;
  const offers = React.useMemo<PantryOfferView[]>(() => {
    const list: PantryOfferView[] = [];
    for (const entry of view.offers) {
      const offer = buildPantryOffer(entry, items, now);
      if (offer) list.push({ entry, offer });
    }
    return list;
  }, [items, now, view.offers]);
  const today = React.useMemo(() => toDateInputValue(now), [now]);
  const tripDefaultExpiry = React.useMemo(() => suggestedRestockExpiry(now), [now]);

  const tripSelections = React.useMemo<ShoppingTripEntryInput[]>(() => {
    const byKey = new Map(shopping.map((entry) => [entry.key, entry]));
    const rows: ShoppingTripEntryInput[] = [];
    for (const [key, newExpiry] of Object.entries(tickExpiries)) {
      const entry = byKey.get(key);
      if (entry && entry.group !== "restock") rows.push({ entry, newExpiry });
    }
    return rows;
  }, [shopping, tickExpiries]);
  const tripCount = tripSelections.length;
  const tripHasInvalidExpiry = tripSelections.some((selection) => {
    const parsed = fromDateInputValue(selection.newExpiry);
    return !parsed || selection.newExpiry < today;
  });
  const tripReady = tripCount > 0 && !tripHasInvalidExpiry;

  const handleCopy = async () => {
    const ok = await copyToClipboard(shoppingListText(shopping));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast({ title: "Shopping list copied", description: "Paste it into your notes or a message.", tone: "success" });
    } else {
      toast({
        title: "Could not copy automatically",
        description: "Your browser blocked clipboard access. Select the list text and copy it manually.",
        tone: "danger",
      });
    }
  };

  const handleGotShopping = (entry: ShoppingItem) => {
    const undo = gotShoppingItem(entry);
    if (!undo) return;
    const offer = buildPantryOffer(entry, items, now);
    toast({
      title: `Got it · ${entry.title}`,
      description: offer
        ? "Removed from the shopping list. Add it to Pantry below if you bought it."
        : "Removed from the shopping list.",
      tone: "success",
      action: {
        label: "Undo",
        onClick: () => {
          undoShoppingChange(undo);
          toast({
            title: "Shopping row restored",
            description: `“${entry.title}” is back on the list.`,
            tone: "default",
          });
        },
      },
    });
  };

  const handlePantryAdd = (entry: ShoppingItem) => {
    const added = addShoppingItemToPantry(entry);
    if (!added) {
      toast({
        title: "Could not add to Pantry",
        description: `“${entry.title}” is no longer an active Pantry item.`,
        tone: "danger",
      });
      return;
    }
    const amount = quantityLabel({ quantity: added.quantityAdded, unit: added.unit });
    const after = quantityLabel({ quantity: added.quantityAfter, unit: added.unit });
    toast({
      title: `Added to Pantry · ${added.title}`,
      description: `+${amount} added (now ${after}).`,
      tone: "success",
    });
  };

  const handleDismissPantryOffer = (entry: ShoppingItem) => {
    dismissShoppingOffer(entry);
  };

  const handleShoppingNotFound = (entry: ShoppingItem) => {
    if (entry.notFound) {
      const undo = clearShoppingNotFound(entry);
      if (!undo) return;
      toast({
        title: `Mark cleared · ${entry.title}`,
        description: "The shopping row is active again.",
        tone: "default",
        action: { label: "Undo", onClick: () => undoShoppingChange(undo) },
      });
      return;
    }
    const undo = markShoppingNotFound(entry);
    if (!undo) return;
    toast({
      title: `Not found · ${entry.title}`,
      description: "Kept on the list and marked Not found. Move it to next week when you are ready.",
      tone: "default",
      action: { label: "Undo", onClick: () => undoShoppingChange(undo) },
    });
  };

  const handleMoveShoppingNextWeek = (entry: ShoppingItem) => {
    const moved = moveShoppingToNextWeek(entry);
    if (!moved) return;
    const until = parseIso(moved.until);
    toast({
      title: `Moved to next week · ${entry.title}`,
      description: until ? `Comes back ${formatShortDate(until)}.` : "Comes back next week.",
      tone: "default",
      action: { label: "Undo", onClick: () => undoShoppingChange(moved.undo) },
    });
  };

  const startTrip = () => {
    setTripMode(true);
    setTickExpiries({});
    setTripSummary(null);
  };

  const cancelTrip = () => {
    setTripMode(false);
    setTickExpiries({});
  };

  const toggleTripRow = (entry: ShoppingItem) => {
    if (entry.group === "restock") return;
    setTickExpiries((current) => {
      if (current[entry.key] !== undefined) {
        const next = { ...current };
        delete next[entry.key];
        return next;
      }
      return { ...current, [entry.key]: tripDefaultExpiry };
    });
  };

  const changeTripExpiry = (key: string, value: string) => {
    setTickExpiries((current) => (current[key] === undefined ? current : { ...current, [key]: value }));
  };

  const completeTrip = () => {
    if (!tripReady) return;
    const completed = completeShoppingTrip(tripSelections);
    if (!completed) {
      toast({
        title: "Could not add trip",
        description: "Every ticked row needs an active Pantry item and today or a later expiry date.",
        tone: "danger",
      });
      return;
    }
    setTripMode(false);
    setTickExpiries({});
    setTripSummary(completed);
  };

  const undoTrip = () => {
    if (!tripSummary) return;
    if (!undoShoppingTrip(tripSummary.undo)) {
      toast({
        title: "Could not undo trip",
        description: "Pantry stock changed after this trip.",
        tone: "danger",
      });
      return;
    }
    setTripMode(false);
    setTickExpiries({});
    setTripSummary(null);
  };

  return {
    shopping,
    offers,
    today,
    copied,
    handleCopy,
    handleGotShopping,
    handlePantryAdd,
    handleDismissPantryOffer,
    handleShoppingNotFound,
    handleMoveShoppingNextWeek,
    tripMode,
    tripCount,
    tickExpiries,
    tripHasInvalidExpiry,
    tripReady,
    tripSummary,
    startTrip,
    cancelTrip,
    toggleTripRow,
    changeTripExpiry,
    completeTrip,
    undoTrip,
  };
}

export type PantryShoppingState = ReturnType<typeof usePantryShopping>;
