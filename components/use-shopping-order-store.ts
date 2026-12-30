"use client";

import * as React from "react";
import { deepEqual } from "@/lib/deep-equal";
import {
  SHOPPING_ORDER_STORAGE_KEY,
  emptyShoppingOrder,
  normalizeShoppingOrder,
  parseShoppingOrder,
  serializeShoppingOrder,
  type ShoppingOrderState,
} from "@/lib/shopping-order";
import { writeLocalStorageValue } from "@/lib/storage-write";

/** Offline store for the local shopping list shop order and sections. */
export function useShoppingOrderStore() {
  const [shoppingOrder, setShoppingOrderState] = React.useState<ShoppingOrderState>(() =>
    emptyShoppingOrder(),
  );
  const orderRef = React.useRef<ShoppingOrderState>(shoppingOrder);
  const hydratedRef = React.useRef(false);

  const applyOrder = React.useCallback((next: ShoppingOrderState, write: boolean) => {
    const normalized = normalizeShoppingOrder(next);
    if (deepEqual(orderRef.current, normalized)) return;
    orderRef.current = normalized;
    setShoppingOrderState(normalized);
    if (write && hydratedRef.current) {
      try {
        writeLocalStorageValue(SHOPPING_ORDER_STORAGE_KEY, serializeShoppingOrder(normalized), {
          warnLabel: "[daystack] Could not save the shop order.",
        });
      } catch {
        // The live shop order stays usable even when browser storage is blocked.
      }
    }
  }, []);

  const setShoppingOrder = React.useCallback(
    (next: ShoppingOrderState) => applyOrder(next, true),
    [applyOrder],
  );
  const getShoppingOrder = React.useCallback(() => orderRef.current, []);

  const hydrate = React.useCallback(() => {
    let loaded = emptyShoppingOrder();
    try {
      loaded = parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY));
    } catch {
      loaded = emptyShoppingOrder();
    }
    hydratedRef.current = true;
    orderRef.current = loaded;
    setShoppingOrderState(loaded);
    return loaded;
  }, []);

  const clearLocal = React.useCallback(() => {
    applyOrder(emptyShoppingOrder(), true);
  }, [applyOrder]);

  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SHOPPING_ORDER_STORAGE_KEY) return;
      applyOrder(parseShoppingOrder(event.newValue), false);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [applyOrder]);

  return React.useMemo(
    () => ({ shoppingOrder, getShoppingOrder, setShoppingOrder, hydrate, clearLocal }),
    [shoppingOrder, getShoppingOrder, setShoppingOrder, hydrate, clearLocal],
  );
}
