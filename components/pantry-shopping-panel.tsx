"use client";

import * as React from "react";
import { Check, ChevronDown, ChevronUp, Copy, Pencil, Share2, ShoppingCart, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ShoppingItem } from "@/lib/pantry";
import { quantityLabel } from "@/lib/pantry";
import type { PantryShoppingState } from "@/components/use-pantry-shopping";
import { ShoppingShareDialog } from "@/components/shopping-share-dialog";
import { ShoppingOrderDialog } from "@/components/shopping-order-dialog";
import { ShoppingTripArchiveSection } from "@/components/shopping-trip-archive-section";
import {
  buildShoppingSectionGroups,
  type ShoppingOrderState,
  type ShoppingSectionId,
} from "@/lib/shopping-order";
import {
  formatTripQuantity,
  parseTripBoughtQuantity,
  shoppingTripSummaryLine,
  type ShoppingTripDraftRow,
} from "@/lib/shopping-trip";
import { cn } from "@/lib/utils";

interface PantryShoppingPanelProps extends PantryShoppingState {
  onCompleteRestock: (entry: ShoppingItem) => void;
  onEditRestock: (entry: ShoppingItem) => void;
}

/** Auto shopping list panel with offers, row actions, trip mode, and copy. */
export function PantryShoppingPanel({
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
  tripRows,
  tripTotalQuantity,
  tripHasInvalidExpiry,
  tripHasInvalidQuantity,
  tripReady,
  tripSummary,
  tripArchive,
  tripArchiveUndo,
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
  onCompleteRestock,
  onEditRestock,
}: PantryShoppingPanelProps) {
  const hasNormalRows = shopping.some((entry) => entry.group !== "restock");
  const [extraTitle, setExtraTitle] = React.useState("");
  const [extraQuantity, setExtraQuantity] = React.useState("");
  const [extraUnit, setExtraUnit] = React.useState("");
  const [extraError, setExtraError] = React.useState<string | null>(null);
  const undoRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (tripSummary) undoRef.current?.focus();
  }, [tripSummary]);
  return (
    <>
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
          Built from bought restock cards, low stock, and food expiring within two days. Add your own one-off
          extras below.
        </p>
        {!tripMode ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={openOrder}
              className="h-11 shrink-0 px-3 text-xs"
            >
              Shop order
            </Button>
            {hasNormalRows ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={startTrip}
                className="h-11 shrink-0 px-3 text-xs"
                aria-label="Start shopping trip"
              >
                Start trip
              </Button>
            ) : null}
            {shoppingOrder.enabled ? (
              <span className="text-[11px] font-semibold text-faint">
                Sections on · {shoppingOrder.sections.length} sections
              </span>
            ) : null}
          </div>
        ) : null}

        <form
          aria-label="Add a shopping extra"
          className="mt-3 rounded-2xl border border-line bg-canvas/45 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            const error = handleAddExtra({ title: extraTitle, quantity: extraQuantity, unit: extraUnit });
            setExtraError(error);
            if (!error) {
              setExtraTitle("");
              setExtraQuantity("");
              setExtraUnit("");
            }
          }}
        >
          <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">Add your own item</p>
          <label htmlFor="shopping-extra-title" className="sr-only">
            Extra item name
          </label>
          <Input
            id="shopping-extra-title"
            value={extraTitle}
            onChange={(event) => {
              setExtraTitle(event.target.value);
              if (extraError) setExtraError(null);
            }}
            placeholder="e.g. Dish soap"
            maxLength={80}
            className="mt-2 h-11 rounded-xl py-0 text-sm"
          />
          <div className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-2">
            <div>
              <label htmlFor="shopping-extra-quantity" className="sr-only">
                Extra amount
              </label>
              <Input
                id="shopping-extra-quantity"
                type="number"
                inputMode="decimal"
                min={0.01}
                max={999}
                step="0.01"
                value={extraQuantity}
                onChange={(event) => setExtraQuantity(event.target.value)}
                placeholder="Amount"
                aria-label="Extra amount"
                className="h-11 rounded-xl py-0 text-sm"
              />
            </div>
            <div>
              <label htmlFor="shopping-extra-unit" className="sr-only">
                Extra unit
              </label>
              <Input
                id="shopping-extra-unit"
                value={extraUnit}
                onChange={(event) => setExtraUnit(event.target.value)}
                placeholder="Unit"
                maxLength={16}
                aria-label="Extra unit"
                className="h-11 rounded-xl py-0 text-sm"
              />
            </div>
            <Button type="submit" variant="secondary" size="sm" className="h-11 px-3 text-xs">
              Add
            </Button>
          </div>
          {extraError ? (
            <p role="alert" className="mt-1.5 text-[11px] font-semibold text-danger">
              {extraError}
            </p>
          ) : null}
        </form>

        {tripSummary ? (
          <div
            role="status"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/25 bg-accent/[0.07] px-3 py-2.5"
          >
            <p className="text-xs font-semibold text-ink">{shoppingTripSummaryLine(tripSummary)}</p>
            <Button
              ref={undoRef}
              type="button"
              variant="secondary"
              size="sm"
              onClick={undoTrip}
              className="h-11 shrink-0 border-accent/25 bg-accent/[0.09] px-3 text-xs text-accent hover:border-accent/40"
              aria-label="Undo shopping trip"
            >
              Undo
            </Button>
          </div>
        ) : null}

        <ShoppingTripArchiveSection
          entries={tripArchive}
          keptUndo={tripArchiveUndo}
          onClear={clearTripArchive}
          onUndoClear={undoTripArchiveClear}
          getUndoToken={getTripArchiveUndoToken}
        />

        {tripMode ? (
          <section
            aria-label="Shopping trip mode"
            className="mt-3 rounded-2xl border border-accent/25 bg-accent/[0.06] p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-ink">Trip mode</p>
              <button
                type="button"
                onClick={cancelTrip}
                aria-label="Cancel shopping trip"
                className="inline-flex min-h-11 items-center rounded-full border border-line px-3 text-[11px] font-semibold text-muted transition hover:border-line-strong hover:text-ink"
              >
                Cancel
              </button>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Tick each bought row, edit its bought amount and pick a new expiry, then add every ticked row to
              Pantry at once. Your draft stays here if you leave and come back.
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-ink" aria-live="polite">
                {tripCount} {tripCount === 1 ? "row" : "rows"} ticked
                {tripCount > 0 && !tripHasInvalidQuantity
                  ? ` · ${formatTripQuantity(tripTotalQuantity)} ${tripTotalQuantity === 1 ? "item" : "items"} total`
                  : ""}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={completeTrip}
                disabled={!tripReady}
                aria-label={
                  tripCount === 0
                    ? "Add ticked shopping rows to Pantry"
                    : `Add ${tripCount} ticked ${tripCount === 1 ? "shopping row" : "shopping rows"} to Pantry`
                }
                className="h-11 border-accent/25 bg-accent/[0.09] px-3 text-xs text-accent hover:border-accent/40 hover:bg-accent/[0.14]"
              >
                {tripCount === 0 ? "Add to Pantry" : `Add ${tripCount} to Pantry`}
              </Button>
            </div>
            {tripCount === 0 ? (
              <p className="mt-1.5 text-[11px] font-medium text-faint">Tick at least one row to start the trip.</p>
            ) : null}
            {tripCount > 0 && tripHasInvalidExpiry ? (
              <p role="alert" className="mt-1.5 text-[11px] font-semibold text-danger">
                Pick today or a later date for every ticked row.
              </p>
            ) : null}
            {tripCount > 0 && tripHasInvalidQuantity ? (
              <p role="alert" className="mt-1.5 text-[11px] font-semibold text-danger">
                Write a bought amount more than 0 and at most 999 for every ticked row.
              </p>
            ) : null}
          </section>
        ) : null}

        {!tripMode && offers.length > 0 ? (
          <div className="mt-4 space-y-2">
            {offers.map(({ entry, offer }) => (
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
            ))}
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
            shoppingOrder={shoppingOrder}
            onCompleteRestock={onCompleteRestock}
            onEditRestock={onEditRestock}
            onRemoveExtra={handleRemoveExtra}
            onGotShopping={handleGotShopping}
            onNotFoundShopping={handleShoppingNotFound}
            onMoveShoppingNextWeek={handleMoveShoppingNextWeek}
            onMoveShoppingRow={handleMoveShoppingRow}
            tripMode={tripMode}
            tripRows={tripRows}
            today={today}
            onToggleTripRow={toggleTripRow}
            onChangeTripExpiry={changeTripExpiry}
            onChangeTripAmount={changeTripAmount}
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
        <Button
          type="button"
          variant="secondary"
          onClick={openShare}
          disabled={shopping.length === 0}
          aria-label="Share or print shopping list"
          className="mt-2 w-full"
        >
          <Share2 className="h-4 w-4" strokeWidth={2} />
          Share or print
        </Button>
        <p className="mt-2.5 text-center text-[11px] leading-relaxed text-faint">
          Paste it into notes, a reminder, or a message to whoever is shopping. Share or print gives a plain-text
          checklist made on this device.
        </p>
      </section>

      <ShoppingOrderDialog
        open={orderOpen}
        order={shoppingOrder}
        shopping={shopping}
        onClose={closeOrder}
        onSave={handleSaveOrder}
      />

      <ShoppingShareDialog
        open={shareOpen}
        dateLabel={shareDateLabel}
        shareText={shareText}
        shopping={shopping}
        shoppingOrder={shoppingOrder}
        onClose={closeShare}
        onCopy={handleShareCopy}
      />

      <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-line/70 bg-surface/40 px-4 py-3.5 text-[11px] leading-relaxed text-faint">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.9} />
        <span>
          Tip: add an estimated value when you add an item. Daystack uses it to estimate the money you save
          when food is used in time.
        </span>
      </div>
    </>
  );
}

function ShoppingGroups({
  shopping,
  shoppingOrder,
  onCompleteRestock,
  onEditRestock,
  onRemoveExtra,
  onGotShopping,
  onNotFoundShopping,
  onMoveShoppingNextWeek,
  onMoveShoppingRow,
  tripMode,
  tripRows,
  today,
  onToggleTripRow,
  onChangeTripExpiry,
  onChangeTripAmount,
}: {
  shopping: ShoppingItem[];
  shoppingOrder?: ShoppingOrderState;
  onCompleteRestock?: (entry: ShoppingItem) => void;
  onEditRestock?: (entry: ShoppingItem) => void;
  onRemoveExtra?: (entry: ShoppingItem) => void;
  onGotShopping?: (entry: ShoppingItem) => void;
  onNotFoundShopping?: (entry: ShoppingItem) => void;
  onMoveShoppingNextWeek?: (entry: ShoppingItem) => void;
  onMoveShoppingRow?: (
    entry: ShoppingItem,
    direction: -1 | 1,
    sectionId: ShoppingSectionId,
  ) => void;
  tripMode: boolean;
  tripRows: Record<string, ShoppingTripDraftRow>;
  today: string;
  onToggleTripRow: (entry: ShoppingItem) => void;
  onChangeTripExpiry: (key: string, value: string) => void;
  onChangeTripAmount: (key: string, value: string) => void;
}) {
  const groups: Array<{
    key: string;
    title: string;
    items: ShoppingItem[];
    sectionId?: ShoppingSectionId;
  }> =
    shoppingOrder?.enabled
      ? buildShoppingSectionGroups(shopping, shoppingOrder).map((section) => ({
          key: `section-${section.id}`,
          title: section.title,
          items: section.items,
          sectionId: section.id,
        }))
      : [
          { key: "group-restock", title: "Restock", items: shopping.filter((entry) => entry.group === "restock") },
          { key: "group-low", title: "Running low", items: shopping.filter((entry) => entry.group === "low") },
          {
            key: "group-use-first",
            title: "Use first, or replace",
            items: shopping.filter((entry) => entry.group === "use-first"),
          },
          { key: "group-manual", title: "Added by you", items: shopping.filter((entry) => entry.group === "manual") },
        ].filter((group) => group.items.length > 0);
  const normalRowProps = {
    onRemoveExtra,
    onGotShopping,
    onNotFoundShopping,
    onMoveShoppingNextWeek,
    tripMode,
    tripRows,
    today,
    onToggleTripRow,
    onChangeTripExpiry,
    onChangeTripAmount,
  };
  return (
    <div className="mt-4 space-y-3">
      {groups.map((group) => (
        <div
          key={group.key}
          data-shopping-section={group.key}
          className="overflow-hidden rounded-2xl border border-line bg-canvas/45"
        >
          <p className="border-b border-line/70 px-3.5 py-2 text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
            {group.title}
          </p>
          {group.items.map((entry, index) => {
            const sectionId = group.sectionId;
            const moveProps =
              sectionId && onMoveShoppingRow && !tripMode && group.items.length > 1
                ? {
                    onMoveRow: (direction: -1 | 1) => onMoveShoppingRow(entry, direction, sectionId),
                    canMoveUp: index > 0,
                    canMoveDown: index < group.items.length - 1,
                  }
                : {};
            return entry.group === "restock" ? (
              <ShoppingRow
                key={entry.key}
                entry={entry}
                onCompleteRestock={onCompleteRestock}
                onEditRestock={onEditRestock}
                {...moveProps}
              />
            ) : (
              <ShoppingRow key={entry.key} entry={entry} {...normalRowProps} {...moveProps} />
            );
          })}
        </div>
      ))}
    </div>
  );
}

function ShoppingRow({
  entry,
  onCompleteRestock,
  onEditRestock,
  onRemoveExtra,
  onGotShopping,
  onNotFoundShopping,
  onMoveShoppingNextWeek,
  onMoveRow,
  canMoveUp = false,
  canMoveDown = false,
  tripMode = false,
  tripRows = {},
  today = "",
  onToggleTripRow,
  onChangeTripExpiry,
  onChangeTripAmount,
}: {
  entry: ShoppingItem;
  onCompleteRestock?: (entry: ShoppingItem) => void;
  onEditRestock?: (entry: ShoppingItem) => void;
  onRemoveExtra?: (entry: ShoppingItem) => void;
  onGotShopping?: (entry: ShoppingItem) => void;
  onNotFoundShopping?: (entry: ShoppingItem) => void;
  onMoveShoppingNextWeek?: (entry: ShoppingItem) => void;
  onMoveRow?: (direction: -1 | 1) => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  tripMode?: boolean;
  tripRows?: Record<string, ShoppingTripDraftRow>;
  today?: string;
  onToggleTripRow?: (entry: ShoppingItem) => void;
  onChangeTripExpiry?: (key: string, value: string) => void;
  onChangeTripAmount?: (key: string, value: string) => void;
}) {
  const isRestock = entry.group === "restock";
  const isManual = entry.group === "manual";
  const tripRow = !isRestock ? tripRows[entry.key] : undefined;
  const tripTicked = tripRow !== undefined;
  const tripQuantity = tripRow?.quantity ?? "";
  const tripQuantityInvalid = tripTicked && parseTripBoughtQuantity(tripQuantity) === null;
  const tripExpiry = tripRow?.newExpiry ?? "";
  return (
    <div
      data-shopping-row-key={entry.key}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line/60 px-3.5 py-3 last:border-b-0"
    >
      {!isRestock && tripMode && onToggleTripRow ? (
        <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            checked={tripTicked}
            onChange={() => onToggleTripRow(entry)}
            aria-label={`Tick ${entry.title} as bought`}
            className="h-5 w-5 cursor-pointer rounded border-line accent-[#c9f26b]"
          />
        </label>
      ) : (
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            entry.group === "use-first" ? "bg-warn" : "bg-accent",
          )}
          aria-hidden="true"
        />
      )}
      <div className="min-w-[9rem] flex-1">
        <p className="break-words text-sm font-semibold text-ink">
          {entry.title}
          <span className="ml-1.5 text-xs font-medium text-faint">
            ×{entry.quantity}
            {entry.unit ? ` ${entry.unit}` : ""}
          </span>
        </p>
        <p className="mt-0.5 text-[11px] leading-snug text-faint">{entry.reasons.join(" · ")}</p>
        {!isRestock && !isManual && entry.notFound ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone="warn" size="sm">
              Not found
            </Badge>
            {!tripMode && onMoveShoppingNextWeek ? (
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
        {!isRestock && tripMode && tripTicked ? (
          <div className="mt-2 grid w-full max-w-[26rem] gap-2 sm:grid-cols-2">
            {onChangeTripAmount ? (
              <div className="flex min-w-0 flex-col gap-1">
                <label
                  htmlFor={`trip-qty-${entry.key}`}
                  className="text-[10px] font-semibold uppercase tracking-[0.1em] text-faint"
                >
                  Bought amount{entry.unit ? ` (${entry.unit})` : ""}
                </label>
                <Input
                  id={`trip-qty-${entry.key}`}
                  type="number"
                  inputMode="decimal"
                  min={0.01}
                  max={999}
                  step="0.01"
                  value={tripQuantity}
                  onChange={(event) => onChangeTripAmount(entry.key, event.target.value)}
                  aria-label={`Bought amount for ${entry.title}`}
                  className={cn(
                    "h-11 rounded-xl py-0 text-sm",
                    tripQuantityInvalid && "border-danger/50",
                  )}
                />
              </div>
            ) : null}
            {onChangeTripExpiry && !isManual ? (
              <div className="flex min-w-0 flex-col gap-1">
                <label
                  htmlFor={`trip-expiry-${entry.key}`}
                  className="text-[10px] font-semibold uppercase tracking-[0.1em] text-faint"
                >
                  New expiry
                </label>
                <Input
                  id={`trip-expiry-${entry.key}`}
                  type="date"
                  min={today}
                  value={tripExpiry}
                  onChange={(event) => onChangeTripExpiry(entry.key, event.target.value)}
                  aria-label={`New expiry for ${entry.title}`}
                  className={cn(
                    "h-11 rounded-xl py-0 text-sm",
                    tripExpiry && tripExpiry < today && "border-danger/50",
                  )}
                />
              </div>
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
      {isManual && onRemoveExtra && !tripMode ? (
        <button
          type="button"
          onClick={() => onRemoveExtra(entry)}
          aria-label={`Remove extra ${entry.title}`}
          title="Remove this extra from the shopping list"
          className="flex min-h-11 shrink-0 items-center rounded-full border border-line px-3 text-[11px] font-bold text-muted transition hover:border-line-strong hover:text-ink"
        >
          Remove
        </button>
      ) : null}
      {!tripMode && onMoveRow ? (
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onMoveRow(-1)}
            disabled={!canMoveUp}
            aria-label={`Move ${entry.title} up`}
            title="Move up"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-line text-muted transition hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronUp className="h-4 w-4" strokeWidth={2.2} />
          </button>
          <button
            type="button"
            onClick={() => onMoveRow(1)}
            disabled={!canMoveDown}
            aria-label={`Move ${entry.title} down`}
            title="Move down"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-line text-muted transition hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronDown className="h-4 w-4" strokeWidth={2.2} />
          </button>
        </div>
      ) : null}
      {!isRestock && !isManual && !tripMode && onGotShopping && onNotFoundShopping ? (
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
