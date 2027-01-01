"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import {
  quantityLabel,
  shoppingListText,
  type ShoppingItem,
} from "@/lib/pantry";
import { buildPantryOffer, buildShoppingRows, type PantryOffer } from "@/lib/shopping";
import {
  SHOPPING_TRIP_DRAFT_RESET_EVENT,
  SHOPPING_TRIP_STORAGE_KEY,
  SHOPPING_TRIP_SUMMARY_CHANGED_EVENT,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
  beginShoppingTripDraft,
  clearStoredShoppingTripSummary,
  emptyShoppingTripDraft,
  evaluateShoppingTripDraft,
  loadStoredShoppingTripDraft,
  loadStoredShoppingTripSummary,
  parseShoppingTripDraft,
  persistStoredShoppingTripDraft,
  persistStoredShoppingTripSummary,
  pruneShoppingTripDraft,
  serializeShoppingTripDraft,
  toggleShoppingTripDraftRow,
  tripDraftDefaults,
  updateShoppingTripDraftRow,
  type ShoppingTripDraft,
  type ShoppingTripSummaryRecord,
} from "@/lib/shopping-trip";
import { formatShortDate, parseIso, toDateInputValue } from "@/lib/dates";
import { notifyBrowserStorageKey, readBrowserStorageValue } from "@/lib/browser-storage";
import {
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
  addShoppingTripToArchive,
  createShoppingTripArchiveEntry,
  emptyShoppingTripArchive,
  parseShoppingTripArchive,
  serializeShoppingTripArchive,
  type ShoppingTripArchive,
} from "@/lib/shopping-trip-archive";
import { keptUndoOutcomeToast, type KeptUndoOutcome } from "@/lib/kept-undo";
import { KEPT_UNDO_STORAGE_FULL_TITLE } from "@/lib/kept-undo-storage";
import {
  handleStorageWriteFailure,
  resetStorageFullNotice,
  writeLocalStorageValue,
} from "@/lib/storage-write";
import {
  SHOPPING_EXTRA_LIMIT,
  validateShoppingExtraInput,
  type ShoppingExtraInput,
} from "@/lib/shopping-extras";
import { shoppingTripKeptUndoCopyMeta } from "@/lib/kept-undo-catalog";
import { buildShoppingShareText } from "@/lib/shopping-share";
import {
  moveShoppingRow,
  shoppingListTextForOrder,
  shoppingSectionTitle,
  type ShoppingOrderState,
  type ShoppingSectionId,
} from "@/lib/shopping-order";

export interface PantryOfferView {
  entry: ShoppingItem;
  offer: PantryOffer;
}

function persistTripDraft(draft: ShoppingTripDraft): void {
  if (typeof window === "undefined") return;
  if (!draft.active && Object.keys(draft.rows).length === 0) {
    try {
      persistStoredShoppingTripDraft(window.localStorage, draft);
    } catch (error) {
      handleStorageWriteFailure(error, {
        warnLabel: "[daystack] Could not save the shopping trip draft.",
      });
    }
    return;
  }
  writeLocalStorageValue(SHOPPING_TRIP_STORAGE_KEY, serializeShoppingTripDraft(draft), {
    warnLabel: "[daystack] Could not save the shopping trip draft.",
  });
}

function persistTripSummary(record: ShoppingTripSummaryRecord): boolean {
  if (typeof window === "undefined") return false;
  try {
    persistStoredShoppingTripSummary(window.localStorage, record);
    resetStorageFullNotice();
    return true;
  } catch (error) {
    handleStorageWriteFailure(error, {
      title: KEPT_UNDO_STORAGE_FULL_TITLE,
      warnLabel: "[daystack] Could not save the shopping trip summary.",
    });
    return false;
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
    shoppingExtras,
    shoppingOrder,
    saveShoppingOrder,
    addShoppingExtra,
    removeShoppingExtra,
    gotShoppingItem,
    markShoppingNotFound,
    clearShoppingNotFound,
    moveShoppingToNextWeek,
    addShoppingItemToPantry,
    dismissShoppingOffer,
    completeShoppingTrip,
    undoShoppingTripSummary,
    shoppingTripArchiveUndo,
    clearTripArchive: clearTripArchiveKept,
    undoKeptCopy,
    getKeptUndoCopyToken,
  } = useApp();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const [copied, setCopied] = React.useState(false);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [orderOpen, setOrderOpen] = React.useState(false);
  const [tripDraft, setTripDraft] = React.useState<ShoppingTripDraft>(emptyShoppingTripDraft);
  const [tripDraftLoaded, setTripDraftLoaded] = React.useState(false);
  const [tripSummaryRecord, setTripSummaryRecord] = React.useState<ShoppingTripSummaryRecord | null>(null);
  const tripSummary = tripSummaryRecord?.summary ?? null;
  const [tripArchive, setTripArchive] = React.useState<ShoppingTripArchive>(() => emptyShoppingTripArchive());
  const tripDraftRef = React.useRef(tripDraft);
  const tripDraftLoadedRef = React.useRef(false);
  const tripArchiveRef = React.useRef(tripArchive);
  tripDraftRef.current = tripDraft;
  tripArchiveRef.current = tripArchive;

  const view = React.useMemo(
    () => buildShoppingRows(items, now, restockState, shoppingState, shoppingExtras),
    [items, now, restockState, shoppingState, shoppingExtras],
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
  const shareText = React.useMemo(
    () => buildShoppingShareText(shopping, now, shoppingOrder),
    [shopping, now, shoppingOrder],
  );
  const shareDateLabel = React.useMemo(() => formatShortDate(now), [now]);

  const applyTripDraft = React.useCallback((next: ShoppingTripDraft) => {
    tripDraftRef.current = next;
    setTripDraft(next);
    if (tripDraftLoadedRef.current) persistTripDraft(next);
  }, []);

  const applyTripArchive = React.useCallback((next: ShoppingTripArchive) => {
    tripArchiveRef.current = next;
    setTripArchive(next);
  }, []);

  const saveTripArchiveEntry = React.useCallback(
    (completed: Parameters<typeof createShoppingTripArchiveEntry>[0], now: Date): boolean => {
      const entry = createShoppingTripArchiveEntry(completed, now.toISOString(), `trip-${now.getTime()}`);
      const next = addShoppingTripToArchive(tripArchiveRef.current, entry);
      const raw = serializeShoppingTripArchive(next);
      const ok = writeLocalStorageValue(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, raw, {
        warnLabel: "[daystack] Could not save the shopping trip archive.",
      });
      if (!ok) return false;
      applyTripArchive(next);
      notifyBrowserStorageKey(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, raw);
      return true;
    },
    [applyTripArchive],
  );

  // Bring back the local trip archive and follow changes from this tab or another tab.
  React.useEffect(() => {
    applyTripArchive(parseShoppingTripArchive(readBrowserStorageValue(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)));
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) return;
      applyTripArchive(parseShoppingTripArchive(readBrowserStorageValue(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [applyTripArchive]);

  // Bring back a kept trip draft and summary after a screen change or reload.
  React.useEffect(() => {
    let stored: ShoppingTripDraft | null = null;
    let storedSummary: ShoppingTripSummaryRecord | null = null;
    try {
      stored = loadStoredShoppingTripDraft(window.localStorage);
    } catch {
      stored = null;
    }
    try {
      storedSummary = loadStoredShoppingTripSummary(window.localStorage, new Date());
    } catch {
      storedSummary = null;
    }
    tripDraftRef.current = stored ?? emptyShoppingTripDraft();
    if (stored) setTripDraft(stored);
    if (storedSummary) setTripSummaryRecord(storedSummary);
    tripDraftLoadedRef.current = true;
    setTripDraftLoaded(true);
  }, []);

  // Reset All, Load Demo, and backup restore clear the kept draft and summary.
  React.useEffect(() => {
    const onReset = () => {
      applyTripDraft(emptyShoppingTripDraft());
      setTripSummaryRecord(null);
      clearStoredShoppingTripSummary();
    };
    window.addEventListener(SHOPPING_TRIP_DRAFT_RESET_EVENT, onReset);
    return () => window.removeEventListener(SHOPPING_TRIP_DRAFT_RESET_EVENT, onReset);
  }, [applyTripDraft]);

  // Keep multiple tabs on the same kept draft and summary. AppProvider owns the
  // 24-hour summary expiry timer and announces changes through the custom event.
  React.useEffect(() => {
    if (!tripDraftLoaded) return;
    const syncSummary = () => {
      let storedSummary: ShoppingTripSummaryRecord | null = null;
      try {
        storedSummary = loadStoredShoppingTripSummary(window.localStorage, new Date());
      } catch {
        storedSummary = null;
      }
      setTripSummaryRecord(storedSummary);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SHOPPING_TRIP_SUMMARY_STORAGE_KEY) {
        syncSummary();
        return;
      }
      if (event.key !== SHOPPING_TRIP_STORAGE_KEY) return;
      const next = parseShoppingTripDraft(event.newValue) ?? emptyShoppingTripDraft();
      tripDraftRef.current = next;
      setTripDraft(next);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, syncSummary);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, syncSummary);
    };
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
    const text = shoppingOrder.enabled
      ? shoppingListTextForOrder(shopping, shoppingOrder)
      : shoppingListText(shopping);
    const ok = await copyToClipboard(text);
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

  const handleAddExtra = (input: ShoppingExtraInput): string | null => {
    const checked = validateShoppingExtraInput(input);
    if (!checked.ok) return checked.error;
    if (shoppingExtras.extras.length >= SHOPPING_EXTRA_LIMIT) {
      return `Keep at most ${SHOPPING_EXTRA_LIMIT} extras on the list.`;
    }
    const { result: added, keptActions } = runKeptAction("shoppingExtra", () =>
      addShoppingExtra(input),
    );
    if (!added) return "Could not add this extra right now.";
    toast({
      title: `Added extra · ${added.extra.title}`,
      description: "One-off item on your shopping list. Tick it in a trip or remove it when bought.",
      tone: "success",
      ...keptActions,
    });
    return null;
  };

  const handleRemoveExtra = (entry: ShoppingItem) => {
    if (!entry.extraId) return;
    const { result: removed, keptActions } = runKeptAction("shoppingExtra", () =>
      removeShoppingExtra(entry.extraId!),
    );
    if (!removed) return;
    toast({
      title: `Removed extra · ${removed.extra.title}`,
      description: "Removed from the shopping list.",
      tone: "default",
      ...keptActions,
    });
  };

  const handleGotShopping = (entry: ShoppingItem) => {
    const { result: undo, keptActions } = runKeptAction("shoppingRow", () =>
      gotShoppingItem(entry),
    );
    if (!undo) return;
    const offer = buildPantryOffer(entry, items, now);
    toast({
      title: `Got it · ${entry.title}`,
      description: offer
        ? "Removed from the shopping list. Add it to Pantry below if you bought it."
        : "Removed from the shopping list.",
      tone: "success",
      ...keptActions,
    });
  };

  const handlePantryAdd = (entry: ShoppingItem) => {
    const { result: added, keptActions } = runKeptAction("pantryAdd", () =>
      addShoppingItemToPantry(entry),
    );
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
      ...keptActions,
    });
  };

  const handleDismissPantryOffer = (entry: ShoppingItem) => {
    dismissShoppingOffer(entry);
  };

  const handleShoppingNotFound = (entry: ShoppingItem) => {
    if (entry.notFound) {
      const { result: undo, keptActions } = runKeptAction("shoppingRow", () =>
        clearShoppingNotFound(entry),
      );
      if (!undo) return;
      toast({
        title: `Mark cleared · ${entry.title}`,
        description: "The shopping row is active again.",
        tone: "default",
        ...keptActions,
      });
      return;
    }
    const { result: undo, keptActions } = runKeptAction("shoppingRow", () =>
      markShoppingNotFound(entry),
    );
    if (!undo) return;
    toast({
      title: `Not found · ${entry.title}`,
      description: "Kept on the list and marked Not found. Move it to next week when you are ready.",
      tone: "default",
      ...keptActions,
    });
  };

  const handleMoveShoppingNextWeek = (entry: ShoppingItem) => {
    const { result: moved, keptActions } = runKeptAction("shoppingRow", () =>
      moveShoppingToNextWeek(entry),
    );
    if (!moved) return;
    const until = parseIso(moved.until);
    toast({
      title: `Moved to next week · ${entry.title}`,
      description: until ? `Comes back ${formatShortDate(until)}.` : "Comes back next week.",
      tone: "default",
      ...keptActions,
    });
  };

  const startTrip = () => {
    if (!shopping.some((entry) => entry.group !== "restock")) {
      toast({
        title: "Nothing to shop for yet",
        description: "Add a low-stock row or your own extra first, then start a trip.",
        tone: "default",
      });
      return false;
    }
    applyTripDraft(beginShoppingTripDraft(tripDraftRef.current));
    setTripSummaryRecord(null);
    clearStoredShoppingTripSummary();
    return true;
  };

  const openShare = () => {
    if (shopping.length === 0) {
      toast({
        title: "Nothing to buy right now",
        description: "Add a low-stock row or your own extra before sharing or printing.",
        tone: "default",
      });
      return false;
    }
    setShareOpen(true);
    return true;
  };

  const closeShare = () => setShareOpen(false);

  const openOrder = () => setOrderOpen(true);
  const closeOrder = () => setOrderOpen(false);

  const handleSaveOrder = (next: ShoppingOrderState): boolean => {
    const { result: change, keptActions } = runKeptAction("shoppingOrder", () =>
      saveShoppingOrder(next),
    );
    if (!change) {
      toast({
        title: "Shop order not changed",
        description: "Change a section order or an item section first.",
        tone: "default",
      });
      return false;
    }
    setOrderOpen(false);
    toast({
      title: next.enabled ? "Shop order saved" : "Shop order off",
      description: next.enabled
        ? "The list, shared text, and printed checklist follow this section order."
        : "The shopping list is back to its usual groups.",
      tone: "success",
      ...keptActions,
    });
    return true;
  };

  const handleMoveShoppingRow = (
    entry: ShoppingItem,
    direction: -1 | 1,
    sectionId: ShoppingSectionId,
  ) => {
    const next = moveShoppingRow(shoppingOrder, shopping, sectionId, entry.key, direction);
    const { result: change, keptActions } = runKeptAction("shoppingOrder", () =>
      saveShoppingOrder(next),
    );
    if (!change) return;
    toast({
      title: `Moved ${entry.title} ${direction < 0 ? "up" : "down"}`,
      description: `Row order in ${shoppingSectionTitle(sectionId)} saved.`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleShareCopy = async (): Promise<boolean> => {
    const ok = await copyToClipboard(shareText);
    if (ok) {
      toast({
        title: "Shopping list text copied",
        description: "Paste it into notes or a message. It stays on this device unless you send it.",
        tone: "success",
      });
    } else {
      toast({
        title: "Could not copy automatically",
        description: "Select the plain text in the share sheet and copy it manually.",
        tone: "danger",
      });
    }
    return ok;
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
    const completedAt = new Date();
    saveTripArchiveEntry(completed, completedAt);
    const record: ShoppingTripSummaryRecord = {
      summary: completed,
      completedAt: completedAt.toISOString(),
    };
    if (!persistTripSummary(record)) {
      // Keep the earlier summary on screen when the new copy cannot be saved.
      // The shared storage handler already showed the storage-full message.
      return;
    }
    setTripSummaryRecord(record);
  };

  const undoTrip = () => {
    if (!tripSummaryRecord) return;
    const outcome = undoShoppingTripSummary(tripSummaryRecord.completedAt);
    if (!outcome.undone) {
      toast(keptUndoOutcomeToast(outcome, shoppingTripKeptUndoCopyMeta(tripSummaryRecord)));
      return;
    }
    applyTripDraft(emptyShoppingTripDraft());
    setTripSummaryRecord(null);
  };

  const clearTripArchive = (confirmed = true): boolean => {
    if (!confirmed) return false;
    return clearTripArchiveKept();
  };

  const undoTripArchiveClear = (expectedSavedAt?: string): KeptUndoOutcome =>
    undoKeptCopy("shoppingTripArchive", expectedSavedAt);

  const getTripArchiveUndoToken = (): string | null =>
    getKeptUndoCopyToken("shoppingTripArchive");

  return {
    shopping,
    offers,
    today,
    copied,
    handleCopy,
    handleAddExtra,
    handleRemoveExtra,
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
    tripArchive: tripArchive.entries,
    tripArchiveUndo: shoppingTripArchiveUndo,
    clearTripArchive,
    undoTripArchiveClear,
    getTripArchiveUndoToken,
    shareOpen,
    openShare,
    closeShare,
    shoppingOrder,
    orderOpen,
    openOrder,
    closeOrder,
    handleSaveOrder,
    handleMoveShoppingRow,
    shareText,
    shareDateLabel,
    handleShareCopy,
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
