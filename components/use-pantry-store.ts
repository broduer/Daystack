"use client";

import * as React from "react";
import {
  createPantryStore,
  type PantryStorage,
  type PantryStore,
} from "@/lib/pantry-store";
import { writeLocalStorageValue } from "@/lib/storage-write";

function browserPantryStorage(): PantryStorage | null {
  if (typeof window === "undefined") return null;
  return {
    getItem(key) {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      writeLocalStorageValue(key, value, {
        warnLabel: "[daystack] Could not save Pantry data.",
      });
    },
  };
}

/**
 * Binds the Pantry store to React and follows cross-tab storage events for the
 * three Pantry sections. AppProvider calls hydrate() with the rest of startup.
 */
export function usePantryStore(providedStore?: PantryStore) {
  const [defaultStore] = React.useState(() =>
    createPantryStore({ storage: browserPantryStorage() }),
  );
  const store = providedStore ?? defaultStore;
  const snapshot = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      store.syncFromStorageEvent(event.key, event.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store]);

  return React.useMemo(
    () => ({
      ...snapshot,
      hydrate: store.hydrate,
      getSections: store.getSections,
      setSections: store.setSections,
      clearLocal: store.clearLocal,
      importBackup: store.importBackup,
    }),
    [snapshot, store],
  );
}

export type PantryStoreBinding = ReturnType<typeof usePantryStore>;
