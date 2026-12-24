"use client";

import * as React from "react";
import { CardEditDialog } from "@/components/card-edit-button";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import {
  DUE_REMINDER_EVENT,
  dueReminderCardIdFromLocation,
} from "@/lib/due-reminders";

/** Opens one card's edit sheet from anywhere in the app. */
export function requestOpenCard(itemId: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DUE_REMINDER_EVENT, { detail: { itemId } }));
}

/**
 * Listens for "?card=<id>" links, service worker taps, and in-app open
 * requests, then opens the matching card's edit sheet on top of any screen.
 */
export function CardDeepLinkOpener() {
  const { items, hydrated } = useApp();
  const { toast } = useToast();
  const [cardId, setCardId] = React.useState<string | null>(null);
  const missingToastRef = React.useRef<string | null>(null);

  const clearCardParam = React.useCallback(() => {
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has("card")) return;
      url.searchParams.delete("card");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // A history failure should not stop the sheet from closing.
    }
  }, []);

  React.useEffect(() => {
    const fromLocation = dueReminderCardIdFromLocation(window.location.search);
    if (fromLocation) setCardId(fromLocation);
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ itemId?: unknown }>).detail;
      if (detail && typeof detail.itemId === "string" && detail.itemId) setCardId(detail.itemId);
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; itemId?: unknown } | null;
      if (!data || data.type !== DUE_REMINDER_EVENT || typeof data.itemId !== "string" || !data.itemId) {
        return;
      }
      setCardId(data.itemId);
    };
    window.addEventListener(DUE_REMINDER_EVENT, onOpen as EventListener);
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener(DUE_REMINDER_EVENT, onOpen as EventListener);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, []);

  React.useEffect(() => {
    if (!hydrated || !cardId) return;
    if (items.some((item) => item.id === cardId)) return;
    if (missingToastRef.current !== cardId) {
      missingToastRef.current = cardId;
      toast({
        title: "Card not found",
        description: "That card is no longer in your stack.",
        tone: "danger",
      });
    }
    setCardId(null);
    clearCardParam();
  }, [hydrated, cardId, items, toast, clearCardParam]);

  const selected = cardId ? (items.find((item) => item.id === cardId) ?? null) : null;
  const close = () => {
    setCardId(null);
    clearCardParam();
  };

  return selected ? <CardEditDialog key={selected.id} item={selected} onClose={close} /> : null;
}
