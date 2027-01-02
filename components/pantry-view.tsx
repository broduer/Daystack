"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Check,
  Clock3,
  Info,
  Minus,
  Plus,
  Search,
  ShoppingCart,
  Sparkles,
  Trash2,
  Utensils,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CalendarExportButton } from "@/components/calendar-export-button";
import { CardEditButton } from "@/components/card-edit-button";
import { RepeatQuickMenu, RepeatSummaryLine } from "@/components/repeat-quick-menu";
import { PantryHistoryPanel, PantryRowHistory } from "@/components/pantry-history-panel";
import { PantryShoppingPanel } from "@/components/pantry-shopping-panel";
import { PantryRestockCards } from "@/components/pantry-restock-cards";
import { CookFirst } from "@/components/cook-first";
import { PantryMealIdeas } from "@/components/pantry-meal-ideas";
import { PantryWeekPlanSection } from "@/components/pantry-week-plan";
import { SafetyReplaceDialog } from "@/components/safety-replace-dialog";
import { MergePantryDialog, PantryDuplicateTidy } from "@/components/pantry-merge";
import {
  AddPantryDialog,
  DeletePantryItemDialog,
  EditRestockDialog,
} from "@/components/pantry-dialogs";
import { usePantryHistory } from "@/components/use-pantry-history";
import { usePantryShopping } from "@/components/use-pantry-shopping";
import { useApp } from "@/components/app-provider";
import { useCompletion } from "@/components/use-completion";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { useNow } from "@/components/hooks";
import { Input } from "@/components/ui/input";
import {
  PANTRY_FILTERS,
  filterPantryItems,
  pantryFilterCounts,
  type PantryFilter,
} from "@/lib/pantry-filter";
import {
  RESTOCK_LATER_DAYS,
  buildRestockCards,
  expiredItems,
  expiryInfo,
  isLowStock,
  isOutOfStock,
  lowStockItems,
  pantryItems,
  quantityLabel,
  stockedPantryItems,
  useSoonItems,
  type ExpiryState,
  type RestockCard as RestockCardModel,
  type RestockPurchase,
  type ShoppingItem,
} from "@/lib/pantry";
import type { ItemHistoryEntry } from "@/lib/item-history";
import { canRestoreItemHistoryEntry } from "@/lib/item-history-restore";
import {
  findPantryDuplicateGroups,
  type PantryMergePreviewOk,
} from "@/lib/pantry-merge";
import { palettePantryAction } from "@/lib/keyboard-shortcuts";
import {
  formatShortDate,
  fromDateInputValue,
  parseIso,
  toDateInputValue,
} from "@/lib/dates";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";

const EXPIRY_TONE: Record<ExpiryState, "danger" | "warn" | "accent" | "mint" | "neutral"> = {
  expired: "danger",
  urgent: "danger",
  soon: "warn",
  week: "accent",
  fresh: "mint",
  none: "neutral",
};

export function PantryView() {
  const router = useRouter();
  const {
    items,
    hydrated,
    adjustQuantity,
    addItems,
    deleteItem,
    loadDemo,
    restockState,
    itemHistory,
    itemHistoryClearUndo,
    clearItemHistory,
    undoKeptCopy,
    getKeptUndoCopyToken,
    restoreItemFromHistory,
    buyRestock,
    laterRestock,
    editRestockPurchase,
    completeRestockPurchase,
    bulkEditPantryItems,
    mergePantryItems,
    safetyUndo,
  } = useApp();
  const complete = useCompletion();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const now = useNow();
  const [addOpen, setAddOpen] = React.useState(false);
  const [deletingItem, setDeletingItem] = React.useState<Item | null>(null);
  const [editingRestock, setEditingRestock] = React.useState<RestockPurchase | null>(null);
  const [pantryQuery, setPantryQuery] = React.useState("");
  const [pantryFilter, setPantryFilter] = React.useState<PantryFilter>("all");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulkStock, setBulkStock] = React.useState("");
  const [bulkExpiry, setBulkExpiry] = React.useState("");
  const [bulkClearExpiry, setBulkClearExpiry] = React.useState(false);
  const [bulkError, setBulkError] = React.useState<string | null>(null);
  const [mergePreview, setMergePreview] = React.useState<PantryMergePreviewOk | null>(null);
  const [mergeError, setMergeError] = React.useState<string | null>(null);
  const [replaceSafetyOpen, setReplaceSafetyOpen] = React.useState(false);
  const mergeSectionRef = React.useRef<HTMLDivElement>(null);
  const handledCommandRef = React.useRef<string | null>(null);
  const searchParams = useSearchParams();
  const history = usePantryHistory(itemHistory);
  const shoppingPanel = usePantryShopping(now);
  const commandActionsRef = React.useRef({
    startTrip: shoppingPanel.startTrip,
    openShare: shoppingPanel.openShare,
  });
  commandActionsRef.current = {
    startTrip: shoppingPanel.startTrip,
    openShare: shoppingPanel.openShare,
  };

  const food = React.useMemo(() => pantryItems(items, now), [items, now]);
  const duplicateGroups = React.useMemo(
    () => findPantryDuplicateGroups(items, now, itemHistory),
    [items, now, itemHistory],
  );
  const inStock = React.useMemo(() => stockedPantryItems(items, now), [items, now]);
  const soon = React.useMemo(() => useSoonItems(items, now), [items, now]);
  const expired = React.useMemo(() => expiredItems(items, now), [items, now]);
  const low = React.useMemo(() => lowStockItems(items, now), [items, now]);
  const filterCounts = React.useMemo(() => pantryFilterCounts(food, now), [food, now]);
  const visibleFood = React.useMemo(
    () => filterPantryItems(food, now, pantryQuery, pantryFilter),
    [food, now, pantryQuery, pantryFilter],
  );
  const pantryFiltersActive = pantryFilter !== "all" || pantryQuery.trim().length > 0;
  const clearPantryFilters = () => {
    setPantryQuery("");
    setPantryFilter("all");
  };
  React.useEffect(() => {
    if (food.length > 0 || (!pantryQuery && pantryFilter === "all")) return;
    setPantryQuery("");
    setPantryFilter("all");
  }, [food.length, pantryFilter, pantryQuery]);
  React.useEffect(() => {
    const foodIds = new Set(food.map((item) => item.id));
    setSelectedIds((current) => {
      const next = current.filter((id) => foodIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [food]);
  const toggleSelected = (id: string) => {
    setBulkError(null);
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  };
  const toggleSelectAllVisible = () => {
    setBulkError(null);
    const visibleIds = visibleFood.map((item) => item.id);
    setSelectedIds((current) => {
      const allSelected = visibleIds.length > 0 && visibleIds.every((id) => current.includes(id));
      if (allSelected) return current.filter((id) => !visibleIds.includes(id));
      return [...new Set([...current, ...visibleIds])];
    });
  };
  const clearBulkEdit = () => {
    setSelectedIds([]);
    setBulkStock("");
    setBulkExpiry("");
    setBulkClearExpiry(false);
    setBulkError(null);
  };
  // Command palette actions open the same form, trip, share sheet, or duplicate list as the tap controls.
  React.useEffect(() => {
    const raw = searchParams.get("action");
    if (!raw) {
      handledCommandRef.current = null;
      return;
    }
    if (!hydrated || handledCommandRef.current === raw) return;
    handledCommandRef.current = raw;
    const action = palettePantryAction(raw);
    if (action === "add-item") {
      setAddOpen(true);
    } else if (action === "start-trip") {
      commandActionsRef.current.startTrip();
    } else if (action === "share") {
      commandActionsRef.current.openShare();
    } else if (action === "merge") {
      if (duplicateGroups.length === 0) {
        toast({
          title: "No duplicate Pantry items",
          description: "Merge needs two active Food rows with the same name and unit.",
          tone: "default",
        });
      } else {
        const mergeable = duplicateGroups.some((group) => group.mergeable && group.preview);
        mergeSectionRef.current?.scrollIntoView({ block: "start" });
        if (!mergeable) {
          toast({
            title: "Duplicates need the same unit",
            description: "Same-name rows can merge only when their unit matches.",
            tone: "default",
          });
        } else {
          window.requestAnimationFrame(() => {
            mergeSectionRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
          });
        }
      }
    }
    router.replace("/pantry", { scroll: false });
  }, [duplicateGroups, hydrated, router, searchParams, toast]);

  const handleBulkApply = () => {
    const { result: outcome, keptActions } = runKeptAction("bulkPantry", () =>
      bulkEditPantryItems({
        ids: selectedIds,
        stock: bulkStock,
        expiry: bulkExpiry,
        clearExpiry: bulkClearExpiry,
      }),
    );
    if (!outcome.ok) {
      const message = outcome.errors.join(" ");
      setBulkError(message);
      toast({ title: "Could not apply bulk edit", description: message, tone: "danger" });
      return;
    }
    setSelectedIds([]);
    setBulkStock("");
    setBulkExpiry("");
    setBulkClearExpiry(false);
    setBulkError(null);
    const count = outcome.changes.length;
    toast({
      title: `Bulk edit applied · ${count} ${count === 1 ? "item" : "items"}`,
      description: `Updated stock or expiry for ${count} ${count === 1 ? "Pantry item" : "Pantry items"}.`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleMergeConfirm = () => {
    if (!mergePreview) return;
    const preview = mergePreview;
    const { result: outcome, keptActions } = runKeptAction("pantryMerge", () =>
      mergePantryItems(preview),
    );
    if (!outcome.ok) {
      setMergeError(outcome.error);
      toast({ title: "Could not merge Pantry items", description: outcome.error, tone: "danger" });
      return;
    }
    const ids = new Set([
      preview.survivorId,
      ...preview.removed.map((entry) => entry.item.id),
    ]);
    setSelectedIds((current) => current.filter((id) => !ids.has(id)));
    setMergePreview(null);
    setMergeError(null);
    const stock = quantityLabel({ quantity: preview.quantityAfter, unit: preview.unit });
    const expiry = preview.expiresAfter ? ` Earliest expiry ${formatShortDate(preview.expiresAfter)}.` : "";
    toast({
      title: `Merged ${preview.count} items into ${preview.title}`,
      description: `${stock} in one row.${expiry}`,
      tone: "success",
      ...keptActions,
    });
  };
  const restockCards = React.useMemo(
    () => buildRestockCards(items, now, restockState),
    [items, now, restockState],
  );
  const handleDone = (item: Item) => {
    const wasExpired = expiryInfo(item, now).state === "expired";
    complete(item, {
      title: "Used",
      describe: (result) => {
        let description = wasExpired
          ? "Cleared from the pantry. Toss it if it has spoiled."
          : "Closed out before it went to waste.";
        if (result.spawnedId && result.nextDate) {
          description = `Next one is set for ${formatShortDate(result.nextDate)}.`;
        }
        return description;
      },
    });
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
    toast({ title: "Demo mode loaded", description: `${count} cards are ready, including a stocked pantry.`, tone: "success" });
  };

  const confirmReplaceSafety = () => {
    const count = loadDemo({ replaceSafety: true });
    setReplaceSafetyOpen(false);
    if (count >= 0) {
      toast({
        title: "Demo mode loaded",
        description: `${count} cards are ready, including a stocked pantry. A safety copy of your previous data is kept for 24 hours.`,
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

  const canRestoreHistoryEntry = React.useCallback(
    (entry: ItemHistoryEntry) => canRestoreItemHistoryEntry(entry, items),
    [items],
  );

  const handleHistoryRestore = (entry: ItemHistoryEntry) => {
    const { result: outcome, keptActions } = runKeptAction("itemHistoryRestore", () =>
      restoreItemFromHistory(entry.id),
    );
    if (!outcome.ok) {
      toast({ title: "Could not restore item", description: outcome.error, tone: "danger" });
      return;
    }
    const expiry = parseIso(outcome.item.expiresAt);
    const stock = quantityLabel({ quantity: outcome.item.quantity, unit: outcome.item.unit ?? null });
    toast({
      title: `Restored · ${outcome.item.title}`,
      description: `Back in Pantry with ${stock}${expiry ? `, expiry ${formatShortDate(expiry)}` : ""}.`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleDeleteConfirm = () => {
    if (!deletingItem) return;
    const title = deletingItem.title;
    const { result: deleted, keptToken, keptActions } = runKeptAction("deletedItem", () =>
      deleteItem(deletingItem.id),
    );
    setDeletingItem(null);
    if (!deleted) {
      toast({ title: "Item is already gone", description: `“${title}” is no longer in Pantry.`, tone: "default" });
      return;
    }
    toast({
      title: `Deleted · ${title}`,
      description: keptToken
        ? "Removed from Pantry. Its item history is kept. Undo is kept for 24 hours."
        : "Removed from Pantry. Its item history is kept.",
      tone: "default",
      ...keptActions,
    });
  };

  const handleRestockBuy = (card: RestockCardModel, newExpiry: string) => {
    const { result: purchase, keptActions } = runKeptAction("restock", () =>
      buyRestock(card.itemId, newExpiry),
    );
    if (!purchase) return;
    const expiry = fromDateInputValue(purchase.newExpiry);
    toast({
      title: "Added to shopping list",
      description: `${purchase.title} ×${purchase.quantity}${purchase.unit ? ` ${purchase.unit}` : ""} is on the list.${
        expiry ? ` New expiry ${formatShortDate(expiry)}.` : ""
      }`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleRestockComplete = (entry: ShoppingItem) => {
    if (!entry.purchaseId) return;
    const { result: completed, keptActions } = runKeptAction("restock", () =>
      completeRestockPurchase(entry.purchaseId!),
    );
    if (!completed) {
      toast({
        title: "Restock row removed",
        description: `“${entry.title}” is no longer an active Pantry item, so stock did not change.`,
        tone: "default",
      });
      return;
    }
    const expiry = parseIso(completed.expiresAt);
    const added = quantityLabel({ quantity: completed.quantityAdded, unit: completed.unit });
    const after = quantityLabel({ quantity: completed.quantityAfter, unit: completed.unit });
    toast({
      title: `Restocked · ${completed.title}`,
      description: `+${added} added to stock (now ${after}).${
        expiry ? ` New expiry ${formatShortDate(expiry)}.` : ""
      }`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleRestockEditOpen = (entry: ShoppingItem) => {
    if (!entry.purchaseId) return;
    const purchase = restockState.purchases.find((item) => item.id === entry.purchaseId);
    if (!purchase) {
      toast({
        title: "Restock row is gone",
        description: "It may have been completed or removed already.",
        tone: "danger",
      });
      return;
    }
    setEditingRestock(purchase);
  };

  const handleRestockEditSave = (quantity: number, newExpiry: string): boolean => {
    if (!editingRestock) return false;
    if (!editRestockPurchase(editingRestock.id, { quantity, newExpiry })) return false;
    const expiry = fromDateInputValue(newExpiry);
    toast({
      title: "Restock row updated",
      description: `${editingRestock.title} ×${quantity}${editingRestock.unit ? ` ${editingRestock.unit}` : ""}${
        expiry ? ` with new expiry ${formatShortDate(expiry)}` : ""
      }.`,
      tone: "success",
    });
    setEditingRestock(null);
    return true;
  };

  const handleRestockLater = (card: RestockCardModel) => {
    const until = laterRestock(card.itemId);
    if (!until) return;
    toast({
      title: `Hidden for ${RESTOCK_LATER_DAYS} days`,
      description: `“${card.title}” comes back as a restock card on ${formatShortDate(new Date(until))}.`,
      tone: "default",
    });
  };

  if (!hydrated) return null;

  return (
    <div className="animate-fade">
      <PageHeader
        eyebrow="Pantry"
        title={
          <>
            Use it before you lose it<span className="text-accent">.</span>
          </>
        }
        description="Everything in the fridge and cupboard, sorted by what expires first. Catch food before it turns, get a simple meal idea, and let the shopping list write itself."
        actions={
          food.length > 0 ? (
            <Button variant="primary" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" strokeWidth={2.3} />
              Add item
            </Button>
          ) : undefined
        }
      />

      {food.length === 0 ? (
        <PantryEmpty
          hasItems={items.length > 0}
          onDemo={handleDemo}
          onAdd={() => setAddOpen(true)}
          onDump={() => router.push("/dump")}
        />
      ) : (
        <>
          <div className="mt-7 grid grid-cols-3 gap-2.5 sm:max-w-2xl sm:gap-3">
            <MiniStat value={String(inStock.length)} label={inStock.length === 1 ? "item in stock" : "items in stock"} />
            <MiniStat
              value={String(soon.length)}
              label="use soon"
              highlight={soon.length > 0}
              icon={<Clock3 className="h-3.5 w-3.5" strokeWidth={2} />}
            />
            <MiniStat
              value={String(low.length)}
              label="running low"
              highlight={low.length > 0}
              icon={<ShoppingCart className="h-3.5 w-3.5" strokeWidth={2} />}
            />
          </div>

          <div className="mt-7 grid gap-6 xl:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] xl:items-start xl:gap-7">
            <div className="min-w-0 space-y-8">
              <PantryRestockCards
                cards={restockCards}
                today={toDateInputValue(now)}
                onBuy={handleRestockBuy}
                onLater={handleRestockLater}
              />

              <section aria-labelledby="use-soon-title">
                <SectionTitle
                  id="use-soon-title"
                  title="Use soon"
                  count={soon.length}
                  hint="Next three days. These move to the front of the line."
                />
                {soon.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-line-strong bg-surface/40 px-4 py-5 text-sm text-muted">
                    {expired.length > 0
                      ? "Nothing else is close to expiring. Check the expired items below."
                      : "Nothing is expiring in the next three days. Your fridge has room to relax."}
                  </div>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {soon.map((item) => {
                      const info = expiryInfo(item, now);
                      return (
                        <div
                          key={item.id}
                          className="flex items-start gap-3 rounded-2xl border border-line bg-surface/85 p-3.5 shadow-card"
                        >
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/[0.045] text-ink">
                            <Utensils className="h-[18px] w-[18px]" strokeWidth={1.8} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                              <p className="break-words text-sm font-bold text-ink">{item.title}</p>
                              <Badge tone={EXPIRY_TONE[info.state]} size="sm">
                                {info.label}
                              </Badge>
                            </div>
                            <p className="mt-1 text-xs text-muted">
                              {quantityLabel(item)} on hand
                              {item.expiresAt ? ` · use by ${formatShortDate(item.expiresAt)}` : ""}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <CookFirst items={items} now={now} />

              <PantryMealIdeas items={items} now={now} />

              <PantryWeekPlanSection items={items} now={now} />

              <section aria-labelledby="all-items-title">
                <SectionTitle
                  id="all-items-title"
                  title="In the pantry"
                  count={food.length}
                  hint="Adjust quantities as you use things. “Used” closes the loop and counts toward food saved."
                />
                {expired.length > 0 ? (
                  <div className="mb-3 flex items-start gap-2.5 rounded-2xl border border-danger/20 bg-danger/[0.06] px-3.5 py-3 text-xs leading-relaxed text-danger">
                    <Info className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.9} />
                    <span>
                      {expired.length === 1 ? "One item is" : `${expired.length} items are`} past the expiry date.
                      Check before eating, then mark as used to clear the pantry.
                    </span>
                  </div>
                ) : null}
                <div className="mb-3.5 rounded-2xl border border-line bg-surface/70 p-3">
                  <label htmlFor="pantry-search" className="sr-only">
                    Search the pantry
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative min-w-0 flex-1">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                        strokeWidth={1.9}
                        aria-hidden="true"
                      />
                      <Input
                        id="pantry-search"
                        type="search"
                        value={pantryQuery}
                        onChange={(event) => setPantryQuery(event.target.value)}
                        placeholder="Search by name, place, or unit"
                        className="h-11 rounded-2xl py-0 pl-9 text-sm"
                      />
                    </div>
                    {pantryFiltersActive ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={clearPantryFilters}
                        className="h-11 shrink-0 px-3 text-xs"
                      >
                        Reset
                      </Button>
                    ) : null}
                  </div>
                  <div
                    role="group"
                    aria-label="Filter pantry items"
                    className="mt-2.5 flex flex-wrap gap-2"
                  >
                    {PANTRY_FILTERS.map((filter) => {
                      const selected = pantryFilter === filter.id;
                      const count = filterCounts[filter.id];
                      return (
                        <button
                          key={filter.id}
                          type="button"
                          aria-pressed={selected}
                          aria-label={`${filter.label}: ${count} ${count === 1 ? "item" : "items"}`}
                          onClick={() => setPantryFilter(filter.id)}
                          className={cn(
                            "inline-flex h-11 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition",
                            selected
                              ? "border-accent/50 bg-accent text-accent-ink"
                              : "border-line bg-canvas/45 text-muted hover:border-line-strong hover:text-ink",
                          )}
                        >
                          {filter.label}
                          <span
                            className={cn(
                              "text-[10.5px] font-bold tabular-nums",
                              selected ? "text-accent-ink/75" : "text-faint",
                            )}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {pantryFiltersActive ? (
                    <p role="status" className="mt-2.5 text-[11px] text-muted">
                      Showing {visibleFood.length} of {food.length} {food.length === 1 ? "item" : "items"}.
                    </p>
                  ) : null}
                </div>
                <div ref={mergeSectionRef}>
                  <PantryDuplicateTidy
                    groups={duplicateGroups}
                    onPreview={(preview) => {
                      setMergeError(null);
                      setMergePreview(preview);
                    }}
                  />
                </div>
                {visibleFood.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-line-strong bg-surface/40 px-4 py-8 text-center">
                    <p className="text-sm font-semibold text-ink">No pantry items match.</p>
                    <p className="mt-1 text-xs text-muted">Try another name or clear the filters.</p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={clearPantryFilters}
                      className="mt-3 h-11 px-3.5 text-xs"
                    >
                      Clear search and filters
                    </Button>
                  </div>
                ) : (
                  <>
                  {visibleFood.length > 0 ? (
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={toggleSelectAllVisible}
                        className="h-11 px-3 text-xs"
                      >
                        {visibleFood.every((item) => selectedIds.includes(item.id))
                          ? "Clear shown selection"
                          : "Select all shown"}
                      </Button>
                      <p className="text-[11px] text-muted" role="status">
                        {selectedIds.length} selected for bulk edit
                      </p>
                    </div>
                  ) : null}
                  {selectedIds.length > 0 ? (
                    <section
                      aria-label="Bulk Pantry edit"
                      className="mb-3 rounded-2xl border border-accent/25 bg-accent/[0.06] p-3"
                    >
                      <p className="text-xs font-bold text-ink">
                        Bulk edit {selectedIds.length} {selectedIds.length === 1 ? "item" : "items"}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                        Leave a field blank to keep it as it is. Expiry changes apply to every selected item.
                      </p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <div className="flex min-w-0 flex-col gap-1">
                          <label htmlFor="bulk-stock" className="text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">
                            New stock
                          </label>
                          <Input
                            id="bulk-stock"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={999}
                            step="0.01"
                            value={bulkStock}
                            onChange={(event) => {
                              setBulkStock(event.target.value);
                              if (bulkError) setBulkError(null);
                            }}
                            placeholder="e.g. 4"
                            className="h-11 rounded-xl py-0 text-sm"
                          />
                        </div>
                        <div className="flex min-w-0 flex-col gap-1">
                          <label htmlFor="bulk-expiry" className="text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">
                            New expiry
                          </label>
                          <Input
                            id="bulk-expiry"
                            type="date"
                            value={bulkExpiry}
                            disabled={bulkClearExpiry}
                            onChange={(event) => {
                              setBulkExpiry(event.target.value);
                              if (event.target.value) setBulkClearExpiry(false);
                              if (bulkError) setBulkError(null);
                            }}
                            className="h-11 rounded-xl py-0 text-sm"
                          />
                        </div>
                      </div>
                      <label className="mt-2 flex min-h-11 items-center gap-2 text-xs text-muted">
                        <input
                          type="checkbox"
                          checked={bulkClearExpiry}
                          onChange={(event) => {
                            setBulkClearExpiry(event.target.checked);
                            if (event.target.checked) setBulkExpiry("");
                            if (bulkError) setBulkError(null);
                          }}
                          className="h-5 w-5 rounded border-line accent-[#c9f26b]"
                        />
                        Clear expiry for selected items
                      </label>
                      {bulkError ? (
                        <p role="alert" className="mt-1 text-[11px] font-semibold text-danger">
                          {bulkError}
                        </p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={handleBulkApply}
                          className="h-11 border-accent/25 bg-accent/[0.09] px-3 text-xs text-accent hover:border-accent/40"
                        >
                          Apply bulk edit
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={clearBulkEdit}
                          className="h-11 px-3 text-xs"
                        >
                          Clear selection
                        </Button>
                      </div>
                    </section>
                  ) : null}
                  <div className="overflow-hidden rounded-3xl border border-line bg-surface/80 shadow-card">
                    {visibleFood.map((item) => (
                      <PantryRow
                        key={item.id}
                        item={item}
                        now={now}
                        history={history.forItem(item.id)}
                        selected={selectedIds.includes(item.id)}
                        onToggleSelected={() => toggleSelected(item.id)}
                        onAdjust={(delta) => adjustQuantity(item.id, delta)}
                        onDone={() => handleDone(item)}
                        onDelete={() => setDeletingItem(item)}
                        onRestoreHistory={handleHistoryRestore}
                        canRestoreHistory={canRestoreHistoryEntry}
                      />
                    ))}
                  </div>
                  </>
                )}
              </section>
            </div>

            <aside className="min-w-0 xl:sticky xl:top-8">
              <PantryShoppingPanel
                {...shoppingPanel}
                onCompleteRestock={handleRestockComplete}
                onEditRestock={handleRestockEditOpen}
              />
            </aside>
          </div>
        </>
      )}

      <PantryHistoryPanel
        entries={history.all}
        onRestore={handleHistoryRestore}
        canRestore={canRestoreHistoryEntry}
        keptUndo={itemHistoryClearUndo}
        onClear={clearItemHistory}
        onUndoClear={(token) => undoKeptCopy("itemHistoryClear", token)}
        getUndoToken={() => getKeptUndoCopyToken("itemHistoryClear")}
      />

      {mergePreview ? (
        <MergePantryDialog
          key={`${mergePreview.survivorId}-${mergePreview.count}`}
          preview={mergePreview}
          error={mergeError}
          onClose={() => {
            setMergePreview(null);
            setMergeError(null);
          }}
          onConfirm={handleMergeConfirm}
        />
      ) : null}

      {deletingItem ? (
        <DeletePantryItemDialog
          item={deletingItem}
          onClose={() => setDeletingItem(null)}
          onConfirm={handleDeleteConfirm}
        />
      ) : null}

      {editingRestock ? (
        <EditRestockDialog
          key={editingRestock.id}
          purchase={editingRestock}
          today={toDateInputValue(now)}
          onClose={() => setEditingRestock(null)}
          onSave={handleRestockEditSave}
        />
      ) : null}

      <SafetyReplaceDialog
        open={replaceSafetyOpen}
        kind="demo"
        savedAt={safetyUndo?.savedAt ?? null}
        onClose={() => setReplaceSafetyOpen(false)}
        onConfirm={confirmReplaceSafety}
      />

      <AddPantryDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSubmit={(draft) => {
          const created = addItems([draft], "manual");
          setAddOpen(false);
          if (created.length > 0) {
            toast({
              title: `${draft.title} added to your pantry`,
              description: draft.expiresAt ? `Expires ${formatShortDate(draft.expiresAt)}.` : "No expiry date set.",
              tone: "success",
            });
          }
        }}
      />
    </div>
  );
}

function MiniStat({
  value,
  label,
  highlight = false,
  icon,
}: {
  value: string;
  label: string;
  highlight?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface/80 px-3.5 py-3 sm:px-4">
      <p className="flex items-center gap-1.5 font-display text-[1.65rem] font-semibold leading-none text-ink">
        <span className={cn(highlight && "text-accent")}>{value}</span>
        {icon ? <span className="text-faint">{icon}</span> : null}
      </p>
      <p className="mt-1.5 truncate text-[11px] font-semibold text-muted sm:text-xs">{label}</p>
    </div>
  );
}

function SectionTitle({ id, title, count, hint }: { id: string; title: string; count?: number; hint: string }) {
  return (
    <div className="mb-3.5">
      <div className="flex items-center gap-2.5">
        <h2 id={id} className="font-display text-[1.6rem] font-semibold leading-none tracking-[-0.02em] text-ink">
          {title}
        </h2>
        {typeof count === "number" ? (
          <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-bold leading-none text-muted">
            {count}
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-faint sm:text-[13px]">{hint}</p>
    </div>
  );
}

export function PantryRow({
  item,
  now,
  onAdjust,
  onDone,
  onDelete,
  history = [],
  selected = false,
  onToggleSelected,
  onRestoreHistory,
  canRestoreHistory,
}: {
  item: Item;
  now: Date;
  onAdjust: (delta: number) => void;
  onDone: () => void;
  onDelete?: () => void;
  history?: ItemHistoryEntry[];
  selected?: boolean;
  onToggleSelected?: () => void;
  onRestoreHistory?: (entry: ItemHistoryEntry) => void;
  canRestoreHistory?: (entry: ItemHistoryEntry) => boolean;
}) {
  const info = expiryInfo(item, now);
  const low = isLowStock(item);
  const out = isOutOfStock(item);
  const expires = parseIso(item.expiresAt);
  const threshold = item.lowStockThreshold ?? 1;

  return (
    <div className="border-b border-line/60 last:border-b-0">
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {onToggleSelected ? (
          <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
            <input
              type="checkbox"
              checked={selected}
              onChange={onToggleSelected}
              aria-label={`Select ${item.title}`}
              className="h-5 w-5 cursor-pointer rounded border-line accent-[#c9f26b]"
            />
          </label>
        ) : null}
        <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.06] bg-white/[0.045] text-ink">
          <Utensils className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <h3 className="break-words text-[15px] font-bold leading-snug text-ink">{item.title}</h3>
            {out ? (
              <Badge tone="danger" size="sm">
                Out of stock
              </Badge>
            ) : low ? (
              <Badge tone="warn" size="sm">
                Low stock
              </Badge>
            ) : null}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-muted">
            <Badge tone={EXPIRY_TONE[info.state]} size="sm">
              {info.label}
            </Badge>
            {expires ? <span className="text-faint">Use by {formatShortDate(expires)}</span> : null}
            {threshold > 0 ? (
              <span className="text-faint">
                Low at {threshold}
                {item.unit ? ` ${item.unit}` : ""}
              </span>
            ) : null}
          </div>
          <RepeatSummaryLine item={item} now={now} className="mt-1.5" />
        </div>
      </div>

      <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:flex-nowrap sm:justify-end sm:gap-2">
        <div className="inline-flex shrink-0 items-center rounded-full border border-line bg-canvas/60 p-1">
          <button
            type="button"
            onClick={() => onAdjust(-1)}
            disabled={item.quantity <= 0}
            aria-label={`Decrease ${item.title} quantity`}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-white/[0.06] hover:text-ink active:scale-90 disabled:pointer-events-none disabled:opacity-30"
          >
            <Minus className="h-4 w-4" strokeWidth={2.2} />
          </button>
          <span
            className="min-w-[4.5rem] px-2 text-center text-[13px] font-bold tabular-nums text-ink"
            aria-live="polite"
            aria-label={`Quantity: ${quantityLabel(item)}`}
          >
            {quantityLabel(item)}
          </span>
          <button
            type="button"
            onClick={() => onAdjust(1)}
            aria-label={`Increase ${item.title} quantity`}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-white/[0.06] hover:text-ink active:scale-90"
          >
            <Plus className="h-4 w-4" strokeWidth={2.2} />
          </button>
        </div>
        <RepeatQuickMenu item={item} now={now} />
        <CardEditButton item={item} />
        <CalendarExportButton
          items={[]}
          scope={{ kind: "card", item }}
          now={now}
          iconOnly
          ariaLabel={`Download calendar file for ${item.title}`}
          title="Download .ics for this item"
          variant="ghost"
          size="sm"
          className="h-11 w-11 shrink-0 px-0"
        />
        {onDelete ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={onDelete}
            className="h-11 w-11 shrink-0 px-0 text-faint hover:text-danger"
            aria-label={`Delete ${item.title} from Pantry`}
            title="Delete from Pantry"
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.9} />
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size="sm"
          onClick={onDone}
          className="ml-auto h-11 border-accent/25 bg-accent/[0.08] px-3.5 text-[13px] text-accent hover:border-accent/40 hover:bg-accent/[0.14] sm:ml-0"
          aria-label={`Mark ${item.title} as used`}
        >
          <Check className="h-4 w-4" strokeWidth={2.4} />
          Used
        </Button>
      </div>
      </div>
      <PantryRowHistory
        title={item.title}
        entries={history}
        onRestore={onRestoreHistory}
        canRestore={canRestoreHistory}
      />
    </div>
  );
}

function PantryEmpty({
  hasItems,
  onDemo,
  onAdd,
  onDump,
}: {
  hasItems: boolean;
  onDemo: () => void;
  onAdd: () => void;
  onDump: () => void;
}) {
  return (
    <section className="mt-8 animate-rise rounded-[2rem] border border-line bg-surface/80 p-6 text-center shadow-card sm:p-10">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface-2 text-accent">
        <Utensils className="h-6 w-6" strokeWidth={1.8} />
      </span>
      <h2 className="mt-4 text-balance font-display text-[1.9rem] font-semibold leading-tight tracking-[-0.025em] text-ink sm:text-4xl">
        Your pantry is empty.
      </h2>
      <p className="mx-auto mt-2.5 max-w-md text-pretty text-sm leading-relaxed text-muted">
        Dump a grocery receipt or add items by hand. Daystack tracks what expires first, suggests a meal, and writes
        your shopping list.
      </p>
      <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
        <Button variant="primary" size="lg" onClick={onDemo}>
          <Sparkles className="h-4 w-4" strokeWidth={2} />
          Load Demo Mode
        </Button>
        <Button variant="secondary" size="lg" onClick={onAdd}>
          <Plus className="h-4 w-4" strokeWidth={2.2} />
          Add an item
        </Button>
      </div>
      <button
        type="button"
        onClick={onDump}
        className="mt-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-muted underline-offset-4 transition hover:text-ink hover:underline"
      >
        Or dump a grocery receipt instead
      </button>
      {hasItems ? (
        <p className="mt-4 text-[11px] text-faint">
          You have cards on the stack, just nothing in the pantry yet. Add a Food item or dump a receipt.
        </p>
      ) : null}
    </section>
  );
}
