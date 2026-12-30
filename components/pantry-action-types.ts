import type { PantryKeptUndoRecorder } from "@/lib/kept-action-undo";
import type { PantryDataState } from "@/lib/pantry-actions";
import type { PantryStoredSections } from "@/lib/pantry-store";
import type { PantryWeekPlan } from "@/lib/pantry-week-plan";
import type { ShoppingOrderState } from "@/lib/shopping-order";
import type { PersistedState } from "@/lib/storage";

export interface PantryActionOptions {
  stateRef: { current: PersistedState };
  commit: (next: PersistedState) => void;
  getPantrySections: () => PantryStoredSections;
  setPantrySections: (sections: Partial<PantryStoredSections>) => void;
  /** Offline use-it-up week plan stored beside the Pantry sections. */
  getWeekPlan?: () => PantryWeekPlan;
  setWeekPlan?: (next: PantryWeekPlan) => void;
  /** Local shopping list shop order and sections. */
  getShoppingOrder?: () => ShoppingOrderState;
  setShoppingOrder?: (next: ShoppingOrderState) => void;
  /** Records kept Undo copies and prunes stale ones after Pantry changes. */
  keptUndo?: PantryKeptUndoRecorder;
}

export interface PantryActionDeps extends PantryActionOptions {
  readPantryData: () => PantryDataState;
  applyPantryData: (next: PantryDataState) => void;
}
