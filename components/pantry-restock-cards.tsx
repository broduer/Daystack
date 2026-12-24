"use client";

import * as React from "react";
import { ShoppingCart } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldLabel, Input } from "@/components/ui/input";
import {
  RESTOCK_LATER_DAYS,
  quantityLabel,
  type RestockCard,
} from "@/lib/pantry";
import { fromDateInputValue } from "@/lib/dates";

/** True when a restock expiry date is blank, malformed, or before today. */
export function isRestockExpiryInvalid(expiry: string, today: string): boolean {
  const parsed = fromDateInputValue(expiry);
  return !parsed || expiry < today;
}

/** Restock cards section: each card buys for the shopping list or hides for later. */
export function PantryRestockCards({
  cards,
  today,
  onBuy,
  onLater,
}: {
  cards: RestockCard[];
  today: string;
  onBuy: (card: RestockCard, newExpiry: string) => void;
  onLater: (card: RestockCard) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby="restock-title">
      <div className="mb-3.5">
        <div className="flex items-center gap-2.5">
          <h2
            id="restock-title"
            className="font-display text-[1.6rem] font-semibold leading-none tracking-[-0.02em] text-ink"
          >
            Restock cards
          </h2>
          <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-bold leading-none text-muted">
            {cards.length}
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-faint sm:text-[13px]">
          Low or expiring items. Buy adds the item to your shopping list. Later hides the card for{" "}
          {RESTOCK_LATER_DAYS} days.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((card) => (
          <RestockCardView
            key={card.itemId}
            card={card}
            today={today}
            onBuy={(expiry) => onBuy(card, expiry)}
            onLater={() => onLater(card)}
          />
        ))}
      </div>
    </section>
  );
}

function RestockCardView({
  card,
  today,
  onBuy,
  onLater,
}: {
  card: RestockCard;
  today: string;
  onBuy: (newExpiry: string) => void;
  onLater: () => void;
}) {
  const [expiry, setExpiry] = React.useState(card.suggestedExpiry);
  const invalid = isRestockExpiryInvalid(expiry, today);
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
