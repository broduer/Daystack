"use client";

import * as React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { ShoppingItem } from "@/lib/pantry";
import {
  SHOPPING_SECTIONS,
  classifyShoppingTitle,
  moveShoppingSection,
  normalizeShoppingOrder,
  shoppingSectionTitle,
  type ShoppingOrderState,
  type ShoppingSectionId,
} from "@/lib/shopping-order";

/**
 * On-device shop order sheet: reorder simple sections and pick one section
 * per current row. Nothing leaves the device.
 */
export function ShoppingOrderDialog({
  open,
  order,
  shopping,
  onClose,
  onSave,
}: {
  open: boolean;
  order: ShoppingOrderState;
  shopping: readonly ShoppingItem[];
  onClose: () => void;
  onSave: (next: ShoppingOrderState) => boolean;
}) {
  const [draft, setDraft] = React.useState<ShoppingOrderState>(() =>
    normalizeShoppingOrder(order),
  );

  React.useEffect(() => {
    if (!open) return;
    setDraft(
      normalizeShoppingOrder({
        ...order,
        sections: [...order.sections],
        assignments: { ...order.assignments },
      }),
    );
  }, [open, order]);

  const move = (sectionId: ShoppingSectionId, direction: -1 | 1) => {
    setDraft((current) => {
      const moved = moveShoppingSection(current, sectionId, direction);
      if (moved.sections.every((id, index) => id === current.sections[index])) return current;
      return { ...moved, enabled: true };
    });
  };

  const setAssignment = (key: string, section: ShoppingSectionId) => {
    setDraft((current) => ({
      ...current,
      enabled: true,
      assignments: { ...current.assignments, [key]: section },
    }));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Shop order and sections"
      description="Choose a local shop order and a simple section for each row. Stored on this device only."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => onSave(normalizeShoppingOrder(draft))}
          >
            Save shop order
          </Button>
        </>
      }
    >
      <label className="flex min-h-11 items-center gap-2 rounded-2xl border border-line bg-canvas/35 px-3 text-sm font-semibold text-ink">
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(event) =>
            setDraft((current) => ({ ...current, enabled: event.target.checked }))
          }
          className="h-5 w-5 rounded border-line accent-[#c9f26b]"
        />
        Use sections on the shopping list
      </label>
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        The list, shared text, and printed checklist follow this order. Pantry stays in expiry order.
      </p>

      <section aria-label="Shop order sections" className="mt-4">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
          Shop order
        </p>
        <ul className="mt-2 space-y-1.5">
          {draft.sections.map((sectionId, index) => {
            const title = shoppingSectionTitle(sectionId);
            return (
              <li
                key={sectionId}
                className="flex items-center gap-2 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2"
              >
                <span className="w-5 text-center text-[11px] font-bold tabular-nums text-faint">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 text-sm font-semibold text-ink">{title}</span>
                <button
                  type="button"
                  onClick={() => move(sectionId, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${title} up`}
                  title="Move up"
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-line text-muted transition hover:border-line-strong hover:text-ink disabled:pointer-events-none disabled:opacity-30"
                >
                  <ChevronUp className="h-4 w-4" strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  onClick={() => move(sectionId, 1)}
                  disabled={index === draft.sections.length - 1}
                  aria-label={`Move ${title} down`}
                  title="Move down"
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-line text-muted transition hover:border-line-strong hover:text-ink disabled:pointer-events-none disabled:opacity-30"
                >
                  <ChevronDown className="h-4 w-4" strokeWidth={2.2} />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {shopping.length > 0 ? (
        <section aria-label="Item sections" className="mt-4">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
            Section for each row
          </p>
          <div className="mt-2 space-y-2">
            {shopping.map((entry) => {
              const selected = draft.assignments[entry.key] ?? classifyShoppingTitle(entry.title);
              return (
                <div
                  key={entry.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2"
                >
                  <span className="min-w-0 flex-1 break-words text-sm font-semibold text-ink">
                    {entry.title}
                  </span>
                  <label className="sr-only" htmlFor={`shop-section-${entry.key}`}>
                    Section for {entry.title}
                  </label>
                  <select
                    id={`shop-section-${entry.key}`}
                    aria-label={`Section for ${entry.title}`}
                    value={selected}
                    onChange={(event) =>
                      setAssignment(entry.key, event.target.value as ShoppingSectionId)
                    }
                    className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-line-strong"
                  >
                    {SHOPPING_SECTIONS.map((section) => (
                      <option key={section.id} value={section.id}>
                        {section.title}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <p className="mt-4 rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
          Add a shopping row to pick its section. You can still set the section order now.
        </p>
      )}
    </Modal>
  );
}
