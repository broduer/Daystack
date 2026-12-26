"use client";

import * as React from "react";
import {
  createReviewStore,
  type ReviewStorage,
  type ReviewStore,
} from "@/lib/review-store";
import { writeLocalStorageValue } from "@/lib/storage-write";

function browserReviewStorage(): ReviewStorage | null {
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
        warnLabel: "[daystack] Could not save review moves.",
      });
    },
  };
}

/**
 * Binds the review move log store to React and follows cross-tab storage
 * events for its key. AppProvider calls hydrate() with the rest of startup.
 */
export function useReviewStore(providedStore?: ReviewStore) {
  const [defaultStore] = React.useState(() =>
    createReviewStore({ storage: browserReviewStorage() }),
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
      getEntries: store.getEntries,
      setEntries: store.setEntries,
      clearLocal: store.clearLocal,
    }),
    [snapshot, store],
  );
}

export type ReviewStoreBinding = ReturnType<typeof useReviewStore>;
