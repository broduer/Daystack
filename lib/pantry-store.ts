import {
  ITEM_HISTORY_STORAGE_KEY,
  normalizeItemHistory,
  parseItemHistory,
  serializeItemHistory,
  type ItemHistoryEntry,
} from "./item-history";
import {
  RESTOCK_STATE_STORAGE_KEY,
  emptyRestockState,
  normalizeRestockState,
  parseRestockState,
  serializeRestockState,
  type RestockState,
} from "./pantry";
import {
  SHOPPING_STATE_STORAGE_KEY,
  emptyShoppingState,
  normalizeShoppingState,
  parseShoppingState,
  serializeShoppingState,
  type ShoppingState,
} from "./shopping";
import {
  SHOPPING_EXTRAS_STORAGE_KEY,
  emptyShoppingExtras,
  normalizeShoppingExtras,
  parseShoppingExtras,
  serializeShoppingExtras,
  type ShoppingExtrasState,
} from "./shopping-extras";
import type { ParsedBackup } from "./storage";

export {
  ITEM_HISTORY_STORAGE_KEY,
  RESTOCK_STATE_STORAGE_KEY,
  SHOPPING_EXTRAS_STORAGE_KEY,
  SHOPPING_STATE_STORAGE_KEY,
};

export const PANTRY_SECTION_NAMES = [
  "itemHistory",
  "restockState",
  "shoppingState",
  "shoppingExtras",
] as const;
export type PantrySectionName = (typeof PANTRY_SECTION_NAMES)[number];

export interface PantryStoredSections {
  itemHistory: ItemHistoryEntry[];
  restockState: RestockState;
  shoppingState: ShoppingState;
  shoppingExtras: ShoppingExtrasState;
}

export interface PantryStoreSnapshot extends PantryStoredSections {
  hydrated: boolean;
}

export type PantryRestoreChoice = "replace" | "keep";
export type PantrySectionChoices = Partial<Record<PantrySectionName, PantryRestoreChoice>>;
export type PantryRestoreStatus = "replaced" | "kept" | "absent";

export interface PantryImportResult {
  sections: PantryStoredSections;
  statuses: Record<PantrySectionName, PantryRestoreStatus>;
}

export interface PantryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CreatePantryStoreOptions {
  storage?: PantryStorage | null;
  warn?: (message: string, error: unknown) => void;
}

export type PantrySectionEvent =
  | { section: "itemHistory"; value: ItemHistoryEntry[] }
  | { section: "restockState"; value: RestockState }
  | { section: "shoppingState"; value: ShoppingState }
  | { section: "shoppingExtras"; value: ShoppingExtrasState };

export interface PantryStore {
  getSnapshot(): PantryStoreSnapshot;
  subscribe(listener: () => void): () => void;
  hydrate(): PantryStoreSnapshot;
  getSections(): PantryStoredSections;
  setSections(next: Partial<PantryStoredSections>): boolean;
  clearLocal(options?: { keepItemHistory?: boolean }): void;
  importBackup(parsed: ParsedBackup, choices?: PantrySectionChoices): PantryImportResult;
  syncFromStorageEvent(key: string | null, newValue: string | null): PantrySectionName | null;
}

export function emptyPantrySections(): PantryStoredSections {
  return {
    itemHistory: [],
    restockState: emptyRestockState(),
    shoppingState: emptyShoppingState(),
    shoppingExtras: emptyShoppingExtras(),
  };
}

const PANTRY_SECTION_KEYS: Record<PantrySectionName, string> = {
  itemHistory: ITEM_HISTORY_STORAGE_KEY,
  restockState: RESTOCK_STATE_STORAGE_KEY,
  shoppingState: SHOPPING_STATE_STORAGE_KEY,
  shoppingExtras: SHOPPING_EXTRAS_STORAGE_KEY,
};

const SAVE_MESSAGES: Record<PantrySectionName, string> = {
  itemHistory: "[daystack] Could not save item history.",
  restockState: "[daystack] Could not save restock cards.",
  shoppingState: "[daystack] Could not save shopping list marks.",
  shoppingExtras: "[daystack] Could not save shopping extras.",
};

export function pantrySectionStorageKey(section: PantrySectionName): string {
  return PANTRY_SECTION_KEYS[section];
}

export function parsePantrySection<K extends PantrySectionName>(
  section: K,
  raw: string | null,
): PantryStoredSections[K] {
  if (section === "itemHistory") return parseItemHistory(raw) as PantryStoredSections[K];
  if (section === "restockState") return parseRestockState(raw) as PantryStoredSections[K];
  if (section === "shoppingExtras") return parseShoppingExtras(raw) as PantryStoredSections[K];
  return parseShoppingState(raw) as PantryStoredSections[K];
}

export function serializePantrySection<K extends PantrySectionName>(
  section: K,
  value: PantryStoredSections[K],
): string {
  if (section === "itemHistory") return serializeItemHistory(value as ItemHistoryEntry[]);
  if (section === "restockState") return serializeRestockState(value as RestockState);
  if (section === "shoppingExtras") return serializeShoppingExtras(value as ShoppingExtrasState);
  return serializeShoppingState(value as ShoppingState);
}

function safeRead(read: (key: string) => string | null, key: string): string | null {
  try {
    return read(key);
  } catch {
    return null;
  }
}

/** Reads all four Pantry sections from storage; bad values fall back to empty. */
export function loadPantrySections(read: (key: string) => string | null): PantryStoredSections {
  return {
    itemHistory: parseItemHistory(safeRead(read, ITEM_HISTORY_STORAGE_KEY)),
    restockState: parseRestockState(safeRead(read, RESTOCK_STATE_STORAGE_KEY)),
    shoppingState: parseShoppingState(safeRead(read, SHOPPING_STATE_STORAGE_KEY)),
    shoppingExtras: parseShoppingExtras(safeRead(read, SHOPPING_EXTRAS_STORAGE_KEY)),
  };
}

/** Maps a cross-tab storage event key to the Pantry section it updates. */
export function pantrySectionSyncEvent(key: string | null, newValue: string | null): PantrySectionEvent | null {
  if (key === ITEM_HISTORY_STORAGE_KEY) {
    return { section: "itemHistory", value: parseItemHistory(newValue) };
  }
  if (key === RESTOCK_STATE_STORAGE_KEY) {
    return { section: "restockState", value: parseRestockState(newValue) };
  }
  if (key === SHOPPING_STATE_STORAGE_KEY) {
    return { section: "shoppingState", value: parseShoppingState(newValue) };
  }
  if (key === SHOPPING_EXTRAS_STORAGE_KEY) {
    return { section: "shoppingExtras", value: parseShoppingExtras(newValue) };
  }
  return null;
}

type SectionDecision<T> = { value: T; status: PantryRestoreStatus };

function decidePantrySection<T>(
  backup: T | null,
  localValue: T,
  choice: PantryRestoreChoice | undefined,
  normalize: (value: T) => T,
): SectionDecision<T> {
  if (backup === null) return { value: localValue, status: "absent" };
  if (choice === "keep") return { value: localValue, status: "kept" };
  return { value: normalize(backup), status: "replaced" };
}

/**
 * Chooses each Pantry section after an import. Older files that lack a section
 * keep the local copy. Version 5 files can choose Replace or Keep per section.
 */
export function resolvePantryBackupSections(
  parsed: ParsedBackup,
  local: PantryStoredSections,
  choices: PantrySectionChoices = {},
): PantryImportResult {
  const history = decidePantrySection(
    parsed.itemHistory,
    local.itemHistory,
    choices.itemHistory,
    normalizeItemHistory,
  );
  const restock = decidePantrySection(
    parsed.restockState,
    local.restockState,
    choices.restockState,
    normalizeRestockState,
  );
  const shopping = decidePantrySection(
    parsed.shoppingState,
    local.shoppingState,
    choices.shoppingState,
    normalizeShoppingState,
  );
  const extras = decidePantrySection(
    parsed.shoppingExtras,
    local.shoppingExtras,
    choices.shoppingExtras,
    normalizeShoppingExtras,
  );
  return {
    sections: {
      itemHistory: history.value,
      restockState: restock.value,
      shoppingState: shopping.value,
      shoppingExtras: extras.value,
    },
    statuses: {
      itemHistory: history.status,
      restockState: restock.status,
      shoppingState: shopping.status,
      shoppingExtras: extras.status,
    },
  };
}

/**
 * Small external store for Pantry data. It loads the four Pantry sections,
 * saves every change, follows cross-tab storage events, and applies backup
 * choices. AppProvider binds it with usePantryStore.
 */
export function createPantryStore(options: CreatePantryStoreOptions = {}): PantryStore {
  const storage = options.storage ?? null;
  const warn =
    options.warn ??
    ((message: string, error: unknown) => {
      console.warn(message, error);
    });
  let snapshot: PantryStoreSnapshot = { ...emptyPantrySections(), hydrated: false };
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  const writeSection = <K extends PantrySectionName>(section: K, value: PantryStoredSections[K]) => {
    if (!snapshot.hydrated || !storage) return;
    try {
      storage.setItem(PANTRY_SECTION_KEYS[section], serializePantrySection(section, value));
    } catch (error) {
      warn(SAVE_MESSAGES[section], error);
    }
  };

  const getSections = (): PantryStoredSections => ({
    itemHistory: snapshot.itemHistory,
    restockState: snapshot.restockState,
    shoppingState: snapshot.shoppingState,
    shoppingExtras: snapshot.shoppingExtras,
  });

  const setSections = (next: Partial<PantryStoredSections>): boolean => {
    const resolved = {
      itemHistory: next.itemHistory ?? snapshot.itemHistory,
      restockState: next.restockState ?? snapshot.restockState,
      shoppingState: next.shoppingState ?? snapshot.shoppingState,
      shoppingExtras: next.shoppingExtras ?? snapshot.shoppingExtras,
    };
    const changedHistory = next.itemHistory !== undefined && resolved.itemHistory !== snapshot.itemHistory;
    const changedRestock = next.restockState !== undefined && resolved.restockState !== snapshot.restockState;
    const changedShopping = next.shoppingState !== undefined && resolved.shoppingState !== snapshot.shoppingState;
    const changedExtras =
      next.shoppingExtras !== undefined && resolved.shoppingExtras !== snapshot.shoppingExtras;
    if (!changedHistory && !changedRestock && !changedShopping && !changedExtras) return false;
    snapshot = { ...resolved, hydrated: snapshot.hydrated };
    if (changedHistory) writeSection("itemHistory", resolved.itemHistory);
    if (changedRestock) writeSection("restockState", resolved.restockState);
    if (changedShopping) writeSection("shoppingState", resolved.shoppingState);
    if (changedExtras) writeSection("shoppingExtras", resolved.shoppingExtras);
    notify();
    return true;
  };

  const hydrate = (): PantryStoreSnapshot => {
    if (snapshot.hydrated) return snapshot;
    const loaded = loadPantrySections((key) => storage?.getItem(key) ?? null);
    snapshot = { ...loaded, hydrated: true };
    notify();
    return snapshot;
  };

  const clearLocal = (clearOptions?: { keepItemHistory?: boolean }) => {
    setSections({
      itemHistory: clearOptions?.keepItemHistory ? snapshot.itemHistory : [],
      restockState: emptyRestockState(),
      shoppingState: emptyShoppingState(),
      shoppingExtras: emptyShoppingExtras(),
    });
  };

  const importBackup = (
    parsed: ParsedBackup,
    choices: PantrySectionChoices = {},
  ): PantryImportResult => {
    const result = resolvePantryBackupSections(parsed, getSections(), choices);
    setSections(result.sections);
    return result;
  };

  const syncFromStorageEvent = (key: string | null, newValue: string | null): PantrySectionName | null => {
    const event = pantrySectionSyncEvent(key, newValue);
    if (!event) return null;
    if (event.section === "itemHistory") setSections({ itemHistory: event.value });
    else if (event.section === "restockState") setSections({ restockState: event.value });
    else if (event.section === "shoppingExtras") setSections({ shoppingExtras: event.value });
    else setSections({ shoppingState: event.value });
    return event.section;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate,
    getSections,
    setSections,
    clearLocal,
    importBackup,
    syncFromStorageEvent,
  };
}
