"use client";

import * as React from "react";
import { Check, Copy, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { quantityLabel, type ShoppingItem } from "@/lib/pantry";
import { oneLine, shoppingShareSections } from "@/lib/shopping-share";
import { emptyShoppingOrder, type ShoppingOrderState } from "@/lib/shopping-order";

/**
 * On-device plain-text share sheet and print checklist. The text is built
 * locally and never fetches or posts anything.
 */
export function ShoppingShareDialog({
  open,
  dateLabel,
  shareText,
  shopping,
  shoppingOrder = emptyShoppingOrder(),
  onClose,
  onCopy,
}: {
  open: boolean;
  dateLabel: string;
  shareText: string;
  shopping: readonly ShoppingItem[];
  shoppingOrder?: ShoppingOrderState;
  onClose: () => void;
  onCopy: () => Promise<boolean>;
}) {
  const [copied, setCopied] = React.useState(false);
  const sections = React.useMemo(
    () => shoppingShareSections(shopping, shoppingOrder),
    [shopping, shoppingOrder],
  );
  const hasItems = shopping.length > 0;

  React.useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

  const handleCopy = async () => {
    const ok = await onCopy();
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handlePrint = () => {
    if (typeof window.print === "function") window.print();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Share or print shopping list"
      description="Plain text made on this device. Nothing is sent or fetched."
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button type="button" variant="secondary" onClick={handlePrint} disabled={!hasItems}>
            <Printer className="h-4 w-4" strokeWidth={2} />
            Print checklist
          </Button>
          <Button type="button" variant="primary" onClick={() => void handleCopy()} disabled={!hasItems}>
            {copied ? (
              <>
                <Check className="h-4 w-4" strokeWidth={2.4} />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" strokeWidth={2} />
                Copy text
              </>
            )}
          </Button>
        </>
      }
    >
      <label htmlFor="shopping-share-text" className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
        Shopping list plain text
      </label>
      <textarea
        id="shopping-share-text"
        readOnly
        value={shareText}
        rows={12}
        className="mt-2 w-full resize-none rounded-2xl border border-line bg-canvas/55 p-3 font-mono text-xs leading-relaxed text-ink outline-none focus:border-line-strong"
      />
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        This text contains only rows from this shopping list. It has no links, device name, or data from other
        apps. Copy or print it while you are offline.
      </p>

      <section
        aria-label="Printable shopping checklist"
        data-print-shopping-list
        data-print-sheet
        className="shopping-print-sheet"
      >
        <h1>Daystack shopping list</h1>
        <p>
          {dateLabel} · {shopping.length} {shopping.length === 1 ? "item" : "items"}
        </p>
        {!hasItems ? (
          <p>Nothing to buy right now.</p>
        ) : (
          sections.map((group) => (
            <div key={group.id}>
              <h2>{group.title}</h2>
              <ul>
                {group.items.map((entry) => (
                  <li key={entry.key}>
                    <span className="shopping-print-box" aria-hidden="true" />
                    <span>
                      {oneLine(entry.title)}
                      {entry.notFound ? " (Not found)" : ""}
                    </span>
                    <span>
                      {quantityLabel({ quantity: entry.quantity, unit: entry.unit })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </Modal>
  );
}
