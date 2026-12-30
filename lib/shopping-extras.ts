import { z } from "zod";

export const SHOPPING_EXTRAS_STORAGE_KEY = "daystack:shopping-extras:v1";
export const SHOPPING_EXTRA_LIMIT = 50;
export const SHOPPING_EXTRA_TITLE_MAX = 80;
export const SHOPPING_EXTRA_UNIT_MAX = 16;

export interface ManualShoppingExtra {
  id: string;
  title: string;
  quantity: number;
  unit: string | null;
  createdAt: string;
}

export interface ShoppingExtrasState {
  extras: ManualShoppingExtra[];
}

export interface ShoppingExtraInput {
  title: string;
  quantity?: string;
  unit?: string;
}

export type ShoppingExtraValidation =
  | { ok: true; title: string; quantity: number; unit: string | null }
  | { ok: false; error: string };

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

export const shoppingExtraSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(SHOPPING_EXTRA_TITLE_MAX),
  quantity: z.number().finite().min(0.01).max(999),
  unit: z.string().max(SHOPPING_EXTRA_UNIT_MAX).nullable(),
  createdAt: isoString,
});

export const shoppingExtrasBackupSchema = z.object({
  extras: z.array(shoppingExtraSchema).max(SHOPPING_EXTRA_LIMIT),
});

const shoppingExtrasFileSchema = z.object({
  version: z.literal(1),
  ...shoppingExtrasBackupSchema.shape,
});

export function emptyShoppingExtras(): ShoppingExtrasState {
  return { extras: [] };
}

function normalizeExtra(extra: ManualShoppingExtra): ManualShoppingExtra | null {
  const title = extra.title.trim().slice(0, SHOPPING_EXTRA_TITLE_MAX);
  if (!title) return null;
  const time = new Date(extra.createdAt).getTime();
  if (Number.isNaN(time)) return null;
  if (!Number.isFinite(extra.quantity)) return null;
  const quantity = Math.round(Math.min(999, Math.max(0.01, extra.quantity)) * 100) / 100;
  const rawUnit = extra.unit?.trim() ?? "";
  const unit = rawUnit ? rawUnit.slice(0, SHOPPING_EXTRA_UNIT_MAX) : null;
  return {
    id: extra.id,
    title,
    quantity,
    unit,
    createdAt: new Date(time).toISOString(),
  };
}

export function normalizeShoppingExtras(state: ShoppingExtrasState): ShoppingExtrasState {
  const extras: ManualShoppingExtra[] = [];
  const seen = new Set<string>();
  for (const candidate of state.extras ?? []) {
    if (extras.length >= SHOPPING_EXTRA_LIMIT) break;
    if (!candidate || typeof candidate.id !== "string" || !candidate.id || seen.has(candidate.id)) continue;
    const normalized = normalizeExtra(candidate);
    if (!normalized) continue;
    seen.add(normalized.id);
    extras.push(normalized);
  }
  return { extras };
}

export function parseShoppingExtras(raw: string | null): ShoppingExtrasState {
  if (!raw) return emptyShoppingExtras();
  try {
    const parsed = shoppingExtrasFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return emptyShoppingExtras();
    return normalizeShoppingExtras({ extras: parsed.data.extras as ManualShoppingExtra[] });
  } catch {
    return emptyShoppingExtras();
  }
}

export function serializeShoppingExtras(state: ShoppingExtrasState): string {
  return JSON.stringify({ version: 1, ...normalizeShoppingExtras(state) });
}

/** Checks the add form fields before an extra is stored. */
export function validateShoppingExtraInput(input: ShoppingExtraInput): ShoppingExtraValidation {
  const title = input.title.trim();
  if (!title) return { ok: false, error: "Enter an item name." };
  if (title.length > SHOPPING_EXTRA_TITLE_MAX) {
    return { ok: false, error: `Keep the name under ${SHOPPING_EXTRA_TITLE_MAX} characters.` };
  }
  const rawQuantity = (input.quantity ?? "").trim();
  let quantity = 1;
  if (rawQuantity) {
    if (!/^\d+(\.\d{1,2})?$/.test(rawQuantity)) {
      return { ok: false, error: "Amount must be a number from 0.01 to 999." };
    }
    quantity = Number(rawQuantity);
    if (!Number.isFinite(quantity) || quantity < 0.01 || quantity > 999) {
      return { ok: false, error: "Amount must be a number from 0.01 to 999." };
    }
  }
  const rawUnit = (input.unit ?? "").trim();
  if (rawUnit.length > SHOPPING_EXTRA_UNIT_MAX) {
    return { ok: false, error: `Keep the unit under ${SHOPPING_EXTRA_UNIT_MAX} characters.` };
  }
  return { ok: true, title, quantity, unit: rawUnit || null };
}

export interface ShoppingExtraAddOutcome {
  state: ShoppingExtrasState;
  extra: ManualShoppingExtra;
  index: number;
}

export function addShoppingExtra(
  state: ShoppingExtrasState,
  input: ShoppingExtraInput,
  now: Date,
  makeId: () => string,
): ShoppingExtraAddOutcome | null {
  const checked = validateShoppingExtraInput(input);
  if (!checked.ok) return null;
  const current = normalizeShoppingExtras(state);
  if (current.extras.length >= SHOPPING_EXTRA_LIMIT) return null;
  const extra: ManualShoppingExtra = {
    id: makeId(),
    title: checked.title,
    quantity: checked.quantity,
    unit: checked.unit,
    createdAt: now.toISOString(),
  };
  return {
    state: { extras: [...current.extras, extra] },
    extra,
    index: current.extras.length,
  };
}

export interface ShoppingExtraRemoveOutcome {
  state: ShoppingExtrasState;
  extra: ManualShoppingExtra;
  index: number;
}

export function removeShoppingExtra(
  state: ShoppingExtrasState,
  extraId: string,
): ShoppingExtraRemoveOutcome | null {
  const current = normalizeShoppingExtras(state);
  const index = current.extras.findIndex((extra) => extra.id === extraId);
  if (index < 0) return null;
  const extra = current.extras[index];
  return {
    state: { extras: current.extras.filter((entry) => entry.id !== extraId) },
    extra,
    index,
  };
}

/** Puts a removed extra back at its old place, or at the end if that place is gone. */
export function restoreShoppingExtra(
  state: ShoppingExtrasState,
  extra: ManualShoppingExtra,
  index: number,
): ShoppingExtrasState {
  const current = normalizeShoppingExtras(state);
  if (current.extras.some((entry) => entry.id === extra.id)) return current;
  if (current.extras.length >= SHOPPING_EXTRA_LIMIT) return current;
  const extras = [...current.extras];
  const at = Math.min(Math.max(0, index), extras.length);
  extras.splice(at, 0, extra);
  return { extras };
}
