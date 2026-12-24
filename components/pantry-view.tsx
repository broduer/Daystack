"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChefHat,
  Clock3,
  Copy,
  Info,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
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
import { Modal } from "@/components/ui/modal";
import { FieldLabel, Input } from "@/components/ui/input";
import { ItemHistoryList } from "@/components/item-history-list";
import { useApp } from "@/components/app-provider";
import { useCompletion } from "@/components/use-completion";
import { useToast } from "@/components/ui/toast";
import { useNow } from "@/components/hooks";
import {
  RESTOCK_LATER_DAYS,
  buildMealIdeas,
  buildRestockCards,
  expiredItems,
  expiryInfo,
  isLowStock,
  isOutOfStock,
  lowStockItems,
  pantryItems,
  quantityLabel,
  shoppingListText,
  stockedPantryItems,
  useSoonItems,
  type ExpiryState,
  type RestockCard as RestockCardModel,
  type RestockPurchase,
  type ShoppingItem,
} from "@/lib/pantry";
import type { ItemHistoryEntry } from "@/lib/item-history";
import { buildPantryOffer, buildShoppingRows } from "@/lib/shopping";
import {
  addDays,
  formatMinutes,
  formatShortDate,
  fromDateInputValue,
  parseIso,
  toDateInputValue,
} from "@/lib/dates";
import type { Item, ItemDraft } from "@/lib/types";
import { cn } from "@/lib/utils";

const EXPIRY_TONE: Record<ExpiryState, "danger" | "warn" | "accent" | "mint" | "neutral"> = {
  expired: "danger",
  urgent: "danger",
  soon: "warn",
  week: "accent",
  fresh: "mint",
  none: "neutral",
};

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
    buyRestock,
    laterRestock,
    removeRestockPurchase,
    editRestockPurchase,
    completeRestockPurchase,
    undoRestockCompletion,
    shoppingState,
    gotShoppingItem,
    markShoppingNotFound,
    clearShoppingNotFound,
    moveShoppingToNextWeek,
    undoShoppingChange,
    addShoppingItemToPantry,
    dismissShoppingOffer,
  } = useApp();
  const complete = useCompletion();
  const { toast } = useToast();
  const now = useNow();
  const [addOpen, setAddOpen] = React.useState(false);
  const [deletingItem, setDeletingItem] = React.useState<Item | null>(null);
  const [editingRestock, setEditingRestock] = React.useState<RestockPurchase | null>(null);
  const [ideaIndex, setIdeaIndex] = React.useState(0);
  const [copied, setCopied] = React.useState(false);

  const food = React.useMemo(() => pantryItems(items, now), [items, now]);
  const inStock = React.useMemo(() => stockedPantryItems(items, now), [items, now]);
  const soon = React.useMemo(() => useSoonItems(items, now), [items, now]);
  const expired = React.useMemo(() => expiredItems(items, now), [items, now]);
  const low = React.useMemo(() => lowStockItems(items, now), [items, now]);
  const restockCards = React.useMemo(
    () => buildRestockCards(items, now, restockState),
    [items, now, restockState],
  );
  const shoppingView = React.useMemo(
    () => buildShoppingRows(items, now, restockState, shoppingState),
    [items, now, restockState, shoppingState],
  );
  const shopping = shoppingView.list;
  const pantryOffers = shoppingView.offers;
  const ideas = React.useMemo(() => buildMealIdeas(items, now), [items, now]);
  const idea = ideas.length > 0 ? ideas[ideaIndex % ideas.length] : null;

  React.useEffect(() => {
    if (ideaIndex >= ideas.length) setIdeaIndex(0);
  }, [ideaIndex, ideas.length]);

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
    const count = loadDemo();
    toast({ title: "Demo mode loaded", description: `${count} cards are ready, including a stocked pantry.`, tone: "success" });
  };

  const handleDeleteConfirm = () => {
    if (!deletingItem) return;
    const title = deletingItem.title;
    const deleted = deleteItem(deletingItem.id);
    setDeletingItem(null);
    if (!deleted) {
      toast({ title: "Item is already gone", description: `“${title}” is no longer in Pantry.`, tone: "default" });
      return;
    }
    toast({
      title: `Deleted · ${title}`,
      description: "Removed from Pantry. Its item history is kept.",
      tone: "default",
    });
  };

  const handleRestockBuy = (card: RestockCardModel, newExpiry: string) => {
    const purchase = buyRestock(card.itemId, newExpiry);
    if (!purchase) return;
    const expiry = fromDateInputValue(purchase.newExpiry);
    toast({
      title: "Added to shopping list",
      description: `${purchase.title} ×${purchase.quantity}${purchase.unit ? ` ${purchase.unit}` : ""} is on the list.${
        expiry ? ` New expiry ${formatShortDate(expiry)}.` : ""
      }`,
      tone: "success",
      action: { label: "Undo", onClick: () => removeRestockPurchase(purchase.id) },
    });
  };

  const handleRestockComplete = (entry: ShoppingItem) => {
    if (!entry.purchaseId) return;
    const completed = completeRestockPurchase(entry.purchaseId);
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
      action: {
        label: "Undo",
        onClick: () => {
          if (!undoRestockCompletion(completed)) {
            toast({
              title: "Could not undo restock",
              description: "The item changed or was removed after this restock.",
              tone: "danger",
            });
          }
        },
      },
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
              {restockCards.length > 0 ? (
                <section aria-labelledby="restock-title">
                  <SectionTitle
                    id="restock-title"
                    title="Restock cards"
                    count={restockCards.length}
                    hint={`Low or expiring items. Buy adds the item to your shopping list. Later hides the card for ${RESTOCK_LATER_DAYS} days.`}
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    {restockCards.map((card) => (
                      <RestockCardView
                        key={card.itemId}
                        card={card}
                        today={toDateInputValue(now)}
                        onBuy={(expiry) => handleRestockBuy(card, expiry)}
                        onLater={() => handleRestockLater(card)}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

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

              <section aria-labelledby="cook-title">
                <SectionTitle
                  id="cook-title"
                  title="Cook tonight"
                  hint="A simple idea built only from food that needs finishing."
                />
                {idea ? (
                  <div className="relative overflow-hidden rounded-3xl border border-accent/20 bg-accent/[0.06] p-5 shadow-card sm:p-6">
                    <div
                      className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-accent/10 blur-3xl"
                      aria-hidden="true"
                    />
                    <div className="relative">
                      <div className="flex items-start justify-between gap-3">
                        <span className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">
                          <ChefHat className="h-4 w-4" strokeWidth={1.9} />
                          Meal idea
                        </span>
                        {ideas.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => setIdeaIndex((previous) => (previous + 1) % ideas.length)}
                            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-accent/25 bg-canvas/30 px-3 text-[11px] font-bold text-accent transition hover:bg-canvas/50 active:scale-95"
                          >
                            <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                            Another idea
                          </button>
                        ) : null}
                      </div>
                      <h3 className="mt-3 text-balance font-display text-[1.7rem] font-semibold leading-[1.08] tracking-[-0.02em] text-ink sm:text-[2rem]">
                        {idea.title}
                      </h3>
                      <p className="mt-2.5 max-w-lg text-pretty text-sm leading-relaxed text-ink/75">{idea.description}</p>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas/40 px-2.5 py-1 text-[11px] font-semibold text-ink">
                          <Clock3 className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
                          About {formatMinutes(idea.minutes)}
                        </span>
                        {idea.uses.map((name) => (
                          <span
                            key={name}
                            className="inline-flex items-center gap-1.5 rounded-full border border-accent/20 bg-accent/[0.08] px-2.5 py-1 text-[11px] font-semibold text-accent"
                          >
                            {name}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-3xl border border-line bg-surface/60 p-5">
                    <p className="text-sm font-semibold text-ink">Nothing needs rescuing tonight.</p>
                    <p className="mt-1 text-sm leading-relaxed text-muted">
                      When something is within three days of expiring, a simple meal idea will appear here.
                    </p>
                  </div>
                )}
              </section>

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
                <div className="overflow-hidden rounded-3xl border border-line bg-surface/80 shadow-card">
                  {food.map((item) => (
                    <PantryRow
                      key={item.id}
                      item={item}
                      now={now}
                      history={itemHistory.filter((entry) => entry.itemId === item.id)}
                      onAdjust={(delta) => adjustQuantity(item.id, delta)}
                      onDone={() => handleDone(item)}
                      onDelete={() => setDeletingItem(item)}
                    />
                  ))}
                </div>
              </section>
            </div>

            <aside className="min-w-0 xl:sticky xl:top-8">
              <section
                aria-labelledby="shopping-title"
                className="rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-faint">
                      <ShoppingCart className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
                      Auto shopping list
                    </p>
                    <h2 id="shopping-title" className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink">
                      {shopping.length === 0 ? "Nothing to buy." : `${shopping.length} ${shopping.length === 1 ? "thing" : "things"} to pick up.`}
                    </h2>
                  </div>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  Built from bought restock cards, low stock, and food expiring within two days. It updates the moment
                  quantities or cards change.
                </p>

                {pantryOffers.length > 0 ? (
                  <div className="mt-4 space-y-2">
                    {pantryOffers.map((entry) => {
                      const offer = buildPantryOffer(entry, items, now);
                      if (!offer) return null;
                      return (
                        <section
                          key={entry.key}
                          aria-label={`Pantry add offer for ${offer.title}`}
                          className="rounded-2xl border border-accent/25 bg-accent/[0.07] p-3"
                        >
                          <p className="text-xs font-semibold text-ink">Add {offer.title} to Pantry?</p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                            Adds {quantityLabel({ quantity: offer.quantity, unit: offer.unit })} to stock (
                            {quantityLabel({ quantity: offer.quantityBefore, unit: offer.unit })} →{" "}
                            {quantityLabel({ quantity: offer.quantityAfter, unit: offer.unit })}).
                          </p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => handlePantryAdd(entry)}
                              aria-label={`Add ${offer.title} to Pantry`}
                              className="h-10 border-accent/25 bg-accent/[0.09] px-3 text-xs text-accent hover:border-accent/40"
                            >
                              Add to Pantry
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleDismissPantryOffer(entry)}
                              aria-label={`Dismiss Pantry add offer for ${offer.title}`}
                              className="h-10 px-3 text-xs"
                            >
                              Not now
                            </Button>
                          </div>
                        </section>
                      );
                    })}
                  </div>
                ) : null}

                {shopping.length === 0 ? (
                  <div className="mt-5 rounded-2xl border border-dashed border-line-strong bg-canvas/40 px-4 py-6 text-center">
                    <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-accent/10 text-accent">
                      <Check className="h-4 w-4" strokeWidth={2.3} />
                    </span>
                    <p className="mt-3 text-sm font-semibold text-ink">You are stocked for now.</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Lower a quantity or let something get close to its date and it shows up here.
                    </p>
                  </div>
                ) : (
                  <ShoppingGroups
                    shopping={shopping}
                    onCompleteRestock={handleRestockComplete}
                    onEditRestock={handleRestockEditOpen}
                    onGotShopping={handleGotShopping}
                    onNotFoundShopping={handleShoppingNotFound}
                    onMoveShoppingNextWeek={handleMoveShoppingNextWeek}
                  />
                )}

                <Button
                  type="button"
                  variant={shopping.length === 0 ? "secondary" : "primary"}
                  onClick={() => void handleCopy()}
                  disabled={shopping.length === 0}
                  className="mt-4 w-full"
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4" strokeWidth={2.4} />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" strokeWidth={2} />
                      Copy shopping list
                    </>
                  )}
                </Button>
                <p className="mt-2.5 text-center text-[11px] leading-relaxed text-faint">
                  Paste it into notes, a reminder, or a message to whoever is shopping.
                </p>
              </section>

              <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-line/70 bg-surface/40 px-4 py-3.5 text-[11px] leading-relaxed text-faint">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.9} />
                <span>
                  Tip: add an estimated value when you add an item. Daystack uses it to estimate the money you save
                  when food is used in time.
                </span>
              </div>
            </aside>
          </div>
        </>
      )}

      {itemHistory.length > 0 ? (
        <section aria-labelledby="pantry-history-title" className="mt-8">
          <details className="rounded-3xl border border-line bg-surface/60 px-4 py-3 shadow-card sm:px-5">
            <summary
              id="pantry-history-title"
              className="cursor-pointer select-none text-sm font-semibold text-ink"
            >
              All item history <span className="font-bold text-faint">({itemHistory.length})</span>
            </summary>
            <p className="mt-1 text-[11px] leading-relaxed text-faint">
              Every Pantry stock change, newest first, including items deleted from Pantry.
            </p>
            <div className="mt-3">
              <ItemHistoryList entries={itemHistory} ariaLabel="Pantry item history" showItemTitle />
            </div>
          </details>
        </section>
      ) : null}

      {deletingItem ? (
        <Modal
          open
          onClose={() => setDeletingItem(null)}
          title={`Delete ${deletingItem.title}?`}
          description={`This removes “${deletingItem.title}” and its stock (${quantityLabel(deletingItem)}) from Pantry. Its item history stays.`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeletingItem(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={handleDeleteConfirm}>
                Delete item
              </Button>
            </>
          }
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

function RestockCardView({
  card,
  today,
  onBuy,
  onLater,
}: {
  card: RestockCardModel;
  today: string;
  onBuy: (newExpiry: string) => void;
  onLater: () => void;
}) {
  const [expiry, setExpiry] = React.useState(card.suggestedExpiry);
  const parsed = fromDateInputValue(expiry);
  const invalid = !parsed || expiry < today;
  return (
    <article className="rounded-3xl border border-accent/20 bg-accent/[0.05] p-4 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.17em] text-accent">Restock</p>
          <h3 className="mt-1 break-words text-[15px] font-bold leading-snug text-ink">{card.title}</h3>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {card.reasons.map((reason) => (
          <Badge
            key={reason}
            tone={reason === "Out of stock" || reason.startsWith("Expired") ? "danger" : "warn"}
            size="sm"
          >
            {reason}
          </Badge>
        ))}
      </div>
      <p className="mt-2.5 text-xs text-muted">
        Suggested amount:{" "}
        <span className="font-semibold text-ink">
          {quantityLabel({ quantity: card.suggestedQuantity, unit: card.unit })}
        </span>
      </p>
      <div className="mt-3">
        <FieldLabel htmlFor={`restock-expiry-${card.itemId}`}>New expiry date</FieldLabel>
        <Input
          id={`restock-expiry-${card.itemId}`}
          type="date"
          min={today}
          value={expiry}
          onChange={(event) => setExpiry(event.target.value)}
          className="h-10 rounded-xl py-0 text-sm"
        />
        {invalid ? (
          <p role="alert" className="mt-1 text-[11px] font-semibold text-danger">
            Pick today or a later date.
          </p>
        ) : null}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onBuy(expiry)}
          disabled={invalid}
          className="h-10 flex-1 border-accent/25 bg-accent/[0.09] px-3 text-xs text-accent hover:border-accent/40 hover:bg-accent/[0.14]"
          aria-label={`Buy ${card.title} and add it to the shopping list`}
        >
          <ShoppingCart className="h-3.5 w-3.5" strokeWidth={2} />
          Buy
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onLater}
          className="h-10 px-3.5 text-xs"
          aria-label={`Hide ${card.title} restock card for ${RESTOCK_LATER_DAYS} days`}
        >
          Later
        </Button>
      </div>
    </article>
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
}: {
  item: Item;
  now: Date;
  onAdjust: (delta: number) => void;
  onDone: () => void;
  onDelete?: () => void;
  history?: ItemHistoryEntry[];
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
      {history.length > 0 ? (
        <details className="mx-4 mb-4 rounded-2xl border border-line/70 bg-canvas/25 px-3.5 py-2.5 sm:mx-5">
          <summary className="cursor-pointer select-none text-xs font-semibold text-muted">
            Item history ({history.length})
          </summary>
          <div className="mt-2.5">
            <ItemHistoryList entries={history} ariaLabel={`Item history for ${item.title}`} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

function ShoppingGroups({
  shopping,
  onCompleteRestock,
  onEditRestock,
  onGotShopping,
  onNotFoundShopping,
  onMoveShoppingNextWeek,
}: {
  shopping: ShoppingItem[];
  onCompleteRestock?: (entry: ShoppingItem) => void;
  onEditRestock?: (entry: ShoppingItem) => void;
  onGotShopping?: (entry: ShoppingItem) => void;
  onNotFoundShopping?: (entry: ShoppingItem) => void;
  onMoveShoppingNextWeek?: (entry: ShoppingItem) => void;
}) {
  const restock = shopping.filter((entry) => entry.group === "restock");
  const low = shopping.filter((entry) => entry.group === "low");
  const useFirst = shopping.filter((entry) => entry.group === "use-first");
  const normalRowProps = {
    onGotShopping,
    onNotFoundShopping,
    onMoveShoppingNextWeek,
  };
  return (
    <div className="mt-4 space-y-3">
      {restock.length > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-canvas/45">
          <p className="border-b border-line/70 px-3.5 py-2 text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
            Restock
          </p>
          {restock.map((entry) => (
            <ShoppingRow
              key={entry.key}
              entry={entry}
              onCompleteRestock={onCompleteRestock}
              onEditRestock={onEditRestock}
            />
          ))}
        </div>
      ) : null}
      {low.length > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-canvas/45">
          <p className="border-b border-line/70 px-3.5 py-2 text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
            Running low
          </p>
          {low.map((entry) => (
            <ShoppingRow key={entry.key} entry={entry} {...normalRowProps} />
          ))}
        </div>
      ) : null}
      {useFirst.length > 0 ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-canvas/45">
          <p className="border-b border-line/70 px-3.5 py-2 text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
            Use first, or replace
          </p>
          {useFirst.map((entry) => (
            <ShoppingRow key={entry.key} entry={entry} {...normalRowProps} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ShoppingRow({
  entry,
  onCompleteRestock,
  onEditRestock,
  onGotShopping,
  onNotFoundShopping,
  onMoveShoppingNextWeek,
}: {
  entry: ShoppingItem;
  onCompleteRestock?: (entry: ShoppingItem) => void;
  onEditRestock?: (entry: ShoppingItem) => void;
  onGotShopping?: (entry: ShoppingItem) => void;
  onNotFoundShopping?: (entry: ShoppingItem) => void;
  onMoveShoppingNextWeek?: (entry: ShoppingItem) => void;
}) {
  const isRestock = entry.group === "restock";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line/60 px-3.5 py-3 last:border-b-0">
      <span
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          entry.group === "use-first" ? "bg-warn" : "bg-accent",
        )}
        aria-hidden="true"
      />
      <div className="min-w-[9rem] flex-1">
        <p className="break-words text-sm font-semibold text-ink">
          {entry.title}
          <span className="ml-1.5 text-xs font-medium text-faint">
            ×{entry.quantity}
            {entry.unit ? ` ${entry.unit}` : ""}
          </span>
        </p>
        <p className="mt-0.5 text-[11px] leading-snug text-faint">{entry.reasons.join(" · ")}</p>
        {!isRestock && entry.notFound ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone="warn" size="sm">
              Not found
            </Badge>
            {onMoveShoppingNextWeek ? (
              <button
                type="button"
                onClick={() => onMoveShoppingNextWeek(entry)}
                aria-label={`Move ${entry.title} shopping row to next week`}
                title="Hide this row for seven days"
                className="inline-flex min-h-11 items-center rounded-full border border-accent/25 bg-accent/[0.08] px-3 text-[11px] font-bold text-accent transition hover:border-accent/40 hover:bg-accent/[0.14] active:scale-95"
              >
                Move to next week
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {isRestock && onCompleteRestock ? (
        <div className="flex shrink-0 items-center gap-1.5">
          {onEditRestock ? (
            <button
              type="button"
              onClick={() => onEditRestock(entry)}
              aria-label={`Edit restock for ${entry.title}`}
              title="Edit amount or new expiry"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-line text-muted transition hover:border-line-strong hover:text-ink"
            >
              <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onCompleteRestock(entry)}
            aria-label={`Complete restock for ${entry.title} and add it to stock`}
            title="Add this amount to Pantry stock with the new expiry"
            className="flex min-h-11 shrink-0 items-center rounded-full border border-line px-3 text-[11px] font-bold text-muted transition hover:border-line-strong hover:text-ink"
          >
            Got it
          </button>
        </div>
      ) : null}
      {!isRestock && onGotShopping && onNotFoundShopping ? (
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onGotShopping(entry)}
            aria-label={`Got it for ${entry.title}`}
            title="Remove this row from the shopping list"
            className="flex min-h-11 shrink-0 items-center rounded-full border border-line px-2.5 text-[11px] font-bold text-muted transition hover:border-line-strong hover:text-ink"
          >
            Got it
          </button>
          <button
            type="button"
            onClick={() => onNotFoundShopping(entry)}
            aria-label={`Not found for ${entry.title}`}
            aria-pressed={Boolean(entry.notFound)}
            title={entry.notFound ? "Clear the Not found mark" : "Keep the row and mark it Not found"}
            className={cn(
              "flex min-h-11 shrink-0 items-center rounded-full border px-2.5 text-[11px] font-bold transition",
              entry.notFound
                ? "border-warn/40 bg-warn/10 text-warn"
                : "border-line text-muted hover:border-line-strong hover:text-ink",
            )}
          >
            Not found
          </button>
        </div>
      ) : null}
    </div>
  );
}

function EditRestockDialog({
  purchase,
  today,
  onClose,
  onSave,
}: {
  purchase: RestockPurchase;
  today: string;
  onClose: () => void;
  onSave: (quantity: number, newExpiry: string) => boolean;
}) {
  const [quantity, setQuantity] = React.useState(String(purchase.quantity));
  const [expiry, setExpiry] = React.useState(purchase.newExpiry);
  const [error, setError] = React.useState<string | null>(null);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsedQuantity = Number(quantity);
    if (!Number.isFinite(parsedQuantity) || parsedQuantity <= 0 || parsedQuantity > 999) {
      setError("Amount must be more than 0 and at most 999.");
      return;
    }
    const parsedExpiry = fromDateInputValue(expiry);
    if (!parsedExpiry || expiry < today) {
      setError("Pick today or a later date.");
      return;
    }
    if (!onSave(Math.round(parsedQuantity * 100) / 100, expiry)) {
      setError("This Restock row could not be saved. Check it and try again.");
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit restock row"
      description={`Change how much of “${purchase.title}” to add to stock or pick a new expiry date before you complete it.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-restock-form" variant="primary">
            Save row
          </Button>
        </>
      }
    >
      <form id="edit-restock-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <FieldLabel htmlFor="restock-row-qty">
            Amount to add{purchase.unit ? ` (${purchase.unit})` : ""}
          </FieldLabel>
          <Input
            id="restock-row-qty"
            type="number"
            inputMode="decimal"
            min={0.01}
            max={999}
            step="0.01"
            value={quantity}
            onChange={(event) => {
              setQuantity(event.target.value);
              setError(null);
            }}
            autoFocus
          />
        </div>
        <div>
          <FieldLabel htmlFor="restock-row-expiry">New expiry date</FieldLabel>
          <Input
            id="restock-row-expiry"
            type="date"
            min={today}
            value={expiry}
            onChange={(event) => {
              setExpiry(event.target.value);
              setError(null);
            }}
          />
        </div>
        {error ? (
          <p
            role="alert"
            className="rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs font-semibold text-danger"
          >
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function AddPantryDialog({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (draft: ItemDraft) => void;
}) {
  const [title, setTitle] = React.useState("");
  const [quantity, setQuantity] = React.useState("1");
  const [unit, setUnit] = React.useState("");
  const [expiry, setExpiry] = React.useState("");
  const [threshold, setThreshold] = React.useState("1");
  const [value, setValue] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const reset = () => {
    setTitle("");
    setQuantity("1");
    setUnit("");
    setExpiry("");
    setThreshold("1");
    setValue("");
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
      setError("Give this item a name.");
      return;
    }
    const parsedQty = Number(quantity);
    const parsedThreshold = Number(threshold);
    const parsedValue = value.trim() === "" ? null : Number(value);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      setError("Quantity must be zero or more.");
      return;
    }
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
      setError("Low stock level must be zero or more.");
      return;
    }
    if (parsedValue !== null && (!Number.isFinite(parsedValue) || parsedValue < 0)) {
      setError("Estimated value must be a positive number or left blank.");
      return;
    }
    const expiryDate = expiry ? fromDateInputValue(expiry) : null;
    const cleanUnit = unit.trim() ? unit.trim().slice(0, 24) : null;
    const nextAction = expiryDate
      ? `Use ${cleanTitle.toLowerCase()} before ${formatShortDate(expiryDate)}`
      : `Add ${cleanTitle.toLowerCase()} to a meal this week`;
    const draft: ItemDraft = {
      title: cleanTitle.slice(0, 80),
      category: "Food",
      nextAction,
      dueAt: null,
      expiresAt: expiryDate ? expiryDate.toISOString() : null,
      amount: parsedValue,
      effortMins: 10,
      locationHint: "Pantry",
      repeatCycle: "none",
      quantity: Math.min(999, parsedQty),
      confidence: 1,
      unit: cleanUnit,
      lowStockThreshold: Math.min(99, parsedThreshold),
      estimatedValue: parsedValue,
    };
    reset();
    onSubmit(draft);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Add a pantry item"
      description="Keep it simple. An expiry date and a low-stock level are enough to make the pantry useful."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="add-pantry-form" variant="primary">
            <Plus className="h-4 w-4" strokeWidth={2.3} />
            Add to pantry
          </Button>
        </>
      }
    >
      <form id="add-pantry-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <FieldLabel htmlFor="pantry-name">Item name</FieldLabel>
          <Input
            id="pantry-name"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setError(null);
            }}
            placeholder="e.g. Greek yogurt"
            maxLength={80}
            autoFocus
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor="pantry-qty">Quantity</FieldLabel>
            <Input
              id="pantry-qty"
              type="number"
              inputMode="decimal"
              min={0}
              max={999}
              step="0.1"
              value={quantity}
              onChange={(event) => {
                setQuantity(event.target.value);
                setError(null);
              }}
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="pantry-unit">Unit (optional)</FieldLabel>
            <Input
              id="pantry-unit"
              value={unit}
              onChange={(event) => setUnit(event.target.value)}
              placeholder="L, pack, eggs"
              maxLength={24}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor="pantry-expiry">Expires (optional)</FieldLabel>
            <Input
              id="pantry-expiry"
              type="date"
              value={expiry}
              min={toDateInputValue(addDays(new Date(), -365))}
              onChange={(event) => setExpiry(event.target.value)}
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="pantry-low">Low stock at</FieldLabel>
            <Input
              id="pantry-low"
              type="number"
              inputMode="numeric"
              min={0}
              max={99}
              step="1"
              value={threshold}
              onChange={(event) => {
                setThreshold(event.target.value);
                setError(null);
              }}
            />
          </div>
        </div>
        <div>
          <FieldLabel htmlFor="pantry-value">Estimated value in USD (optional)</FieldLabel>
          <Input
            id="pantry-value"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            placeholder="e.g. 4.50"
          />
          <p className="mt-1.5 text-[11px] leading-relaxed text-faint">
            Used to estimate money saved when you use this item before it expires.
          </p>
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
