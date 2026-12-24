"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import {
  quantityLabel,
  shoppingListText,
  type ShoppingItem,
} from "@/lib/pantry";
import { buildPantryOffer, buildShoppingRows, type PantryOffer } from "@/lib/shopping";
import type { ShoppingTripCompleted } from "@/lib/pantry-actions";
import {
  SHOPPING_TRIP_DRAFT_RESET_EVENT,
  SHOPPING_TRIP_STORAGE_KEY,
  beginShoppingTripDraft,
  emptyShoppingTripDraft,
  evaluateShoppingTripDraft,
  loadStoredShoppingTripDraft,
  parseShoppingTripDraft,
  persistStoredShoppingTripDraft,
  pruneShoppingTripDraft,
  toggleShoppingTripDraftRow,
  tripDraftDefaults,
  updateShoppingTripDraftRow,
  type ShoppingTripDraft,
} from "@/lib/shopping-trip";
import { formatShortDate, parseIso, toDateInputValue } from "@/lib/dates";

export interface PantryOfferView {
  entry: ShoppingItem;
  offer: PantryOffer;
}

function persistTripDraft(draft: ShoppingTripDraft): void {
  if (typeof window === "undefined") return;
  try {
    persistStoredShoppingTripDraft(window.localStorage, draft);
  } catch (error) {
    console.warn("[daystack] Could not save the shopping trip draft.", error);
  }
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
 * offers, and a kept trip draft with edited bought amounts and one shared
 * Undo token.
 */
export function usePantryShopping(now: Date) {
  const {
    items,
    hydrated,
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
  const [tripDraft, setTripDraft] = React.useState<ShoppingTripDraft>(emptyShoppingTripDraft);
  const [tripDraftLoaded, setTripDraftLoaded] = React.useState(false);
  const [tripSummary, setTripSummary] = React.useState<ShoppingTripCompleted | null>(null);
  const tripDraftRef = React.useRef(tripDraft);
  const tripDraftLoadedRef = React.useRef(false);
  tripDraftRef.current = tripDraft;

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

  const applyTripDraft = React.useCallback((next: ShoppingTripDraft) => {
    tripDraftRef.current = next;
    setTripDraft(next);
    if (tripDraftLoadedRef.current) persistTripDraft(next);
  }, []);

  // Bring back a kept trip draft after a screen change or reload.
  React.useEffect(() => {
    let stored: ShoppingTripDraft | null = null;
    try {
      stored = loadStoredShoppingTripDraft(window.localStorage);
    } catch {
      stored = null;
    }
    tripDraftRef.current = stored ?? emptyShoppingTripDraft();
    if (stored) setTripDraft(stored);
    tripDraftLoadedRef.current = true;
    setTripDraftLoaded(true);
  }, []);

  // Reset All, Load Demo, and backup restore clear the kept draft and any open trip.
  React.useEffect(() => {
    const onReset = () => {
      applyTripDraft(emptyShoppingTripDraft());
      setTripSummary(null);
    };
    window.addEventListener(SHOPPING_TRIP_DRAFT_RESET_EVENT, onReset);
    return () => window.removeEventListener(SHOPPING_TRIP_DRAFT_RESET_EVENT, onReset);
  }, [applyTripDraft]);

  // Keep multiple tabs on the same kept draft.
  React.useEffect(() => {
    if (!tripDraftLoaded) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SHOPPING_TRIP_STORAGE_KEY) return;
      const next = parseShoppingTripDraft(event.newValue) ?? emptyShoppingTripDraft();
      tripDraftRef.current = next;
      setTripDraft(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [tripDraftLoaded]);

  // Drop ticked rows that are no longer on the normal shopping list, and end a trip with no rows.
  React.useEffect(() => {
    if (!tripDraftLoaded || !hydrated) return;
    const normalRows = shopping.filter((entry) => entry.group !== "restock");
    const current = tripDraftRef.current;
    if (normalRows.length === 0) {
      if (current.active || Object.keys(current.rows).length > 0) {
        applyTripDraft(emptyShoppingTripDraft());
      }
      return;
    }
    const validKeys = new Set(normalRows.map((entry) => entry.key));
    const next = pruneShoppingTripDraft(current, validKeys);
    if (next === current) return;
    applyTripDraft(next);
  }, [hydrated, shopping, tripDraftLoaded, applyTripDraft]);

  const evaluation = React.useMemo(
    () => evaluateShoppingTripDraft(tripDraft, shopping, today),
    [tripDraft, shopping, today],
  );
  const tripMode = tripDraft.active;
  const tripCount = evaluation.count;
  const tripTotalQuantity = evaluation.totalQuantity;
  const tripHasInvalidExpiry = evaluation.hasInvalidExpiry;
  const tripHasInvalidQuantity = evaluation.hasInvalidQuantity;
  const tripReady = evaluation.ready;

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
    applyTripDraft(beginShoppingTripDraft(tripDraftRef.current));
    setTripSummary(null);
  };

  const cancelTrip = () => {
    applyTripDraft(emptyShoppingTripDraft());
  };

  const toggleTripRow = (entry: ShoppingItem) => {
    if (entry.group === "restock") return;
    const defaults = tripDraftDefaults(entry, now);
    applyTripDraft(toggleShoppingTripDraftRow(tripDraftRef.current, entry.key, defaults));
  };

  const changeTripExpiry = (key: string, value: string) => {
    applyTripDraft(updateShoppingTripDraftRow(tripDraftRef.current, key, "newExpiry", value));
  };

  const changeTripAmount = (key: string, value: string) => {
    applyTripDraft(updateShoppingTripDraftRow(tripDraftRef.current, key, "quantity", value));
  };

  const completeTrip = () => {
    if (!evaluation.ready) return;
    const completed = completeShoppingTrip(evaluation.selections);
    if (!completed) {
      toast({
        title: "Could not add trip",
        description:
          "Every ticked row needs an active Pantry item, a bought amount up to 999, and today or a later expiry date.",
        tone: "danger",
      });
      return;
    }
    applyTripDraft(emptyShoppingTripDraft());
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
    applyTripDraft(emptyShoppingTripDraft());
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
    tripRows: tripDraft.rows,
    tripTotalQuantity,
    tripHasInvalidExpiry,
    tripHasInvalidQuantity,
    tripReady,
    tripSummary,
    startTrip,
    cancelTrip,
    toggleTripRow,
    changeTripExpiry,
    changeTripAmount,
    completeTrip,
    undoTrip,
  };
}

export type PantryShoppingState = ReturnType<typeof usePantryShopping>;
