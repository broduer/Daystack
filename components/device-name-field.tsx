"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { cleanDeviceName, DEVICE_NAME_MAX_LENGTH } from "@/lib/device-names";

/** Shows a device name with a button to change it. */
export function DeviceNameField({
  label,
  name,
  hint,
  placeholder,
  onSave,
}: {
  label: string;
  name: string;
  hint: string;
  placeholder: string;
  onSave: (name: string) => boolean;
}) {
  const { toast } = useToast();
  const [draft, setDraft] = React.useState<string | null>(null);
  const id = React.useId();
  if (draft === null) {
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(name)} className="mt-1 h-auto min-h-11 w-full whitespace-normal break-words px-3 text-xs">
        {name ? `Change the name “${name}”` : label}
      </Button>
    );
  }
  return (
    <form
      className="mt-2"
      onSubmit={(event) => {
        event.preventDefault();
        const next = cleanDeviceName(draft);
        // A full storage already shows its own notice.
        if (!onSave(next)) return;
        setDraft(null);
        toast({ title: next ? `Named “${next}”` : "Name removed", tone: "success" });
      }}
    >
      <label htmlFor={id} className="text-[11px] font-semibold text-muted">{label}</label>
      <Input id={id} value={draft} autoFocus autoComplete="off" maxLength={DEVICE_NAME_MAX_LENGTH} placeholder={placeholder} onChange={(event) => setDraft(event.target.value)} className="mt-1 h-11 rounded-2xl py-0 text-sm" />
      <p className="mt-1 text-[11px] leading-relaxed text-faint">{hint}</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Button type="submit" variant="secondary" size="sm" className="h-11 px-3 text-xs">Save name</Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)} className="h-11 px-3 text-xs">Cancel</Button>
      </div>
    </form>
  );
}
