"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useBackupFolderActions } from "@/components/use-backup-folder";
import { backupPasswordStore, useBackupPassword } from "@/components/use-backup-password";
import { PASSWORD_MAX_LENGTH, passwordProblem, type OpenedBackup, type ProtectedBackup } from "@/lib/protected-backup";
import { cn } from "@/lib/utils";

const LOST_TEXT = "If you lose this password, the backups made with it are lost too. Nobody can open them, and Daystack cannot reset the password. Write it down or keep it in a password manager.";

const fieldClass = "mt-1 h-11 rounded-2xl py-0 text-sm";

function ShowPassword({ show, onChange }: { show: boolean; onChange: (show: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center gap-2.5 text-xs font-semibold text-muted">
      <input type="checkbox" checked={show} onChange={(event) => onChange(event.target.checked)} className="h-5 w-5 shrink-0 accent-accent" />
      Show password
    </label>
  );
}

function PasswordForm({ changing, onCancel, onSaved }: { changing: boolean; onCancel: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const { replaceToday } = useBackupFolderActions();
  const [password, setPassword] = React.useState("");
  const [again, setAgain] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [understood, setUnderstood] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const id = React.useId();

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const found = passwordProblem(password, again) ?? (understood ? null : "Tick the box to show that you understand.");
    setProblem(found);
    if (found || busy) return;
    setBusy(true);
    const saved = await backupPasswordStore.set(password);
    if (!saved) {
      setBusy(false);
      setProblem("The password could not be saved in this browser. Backups stay as they were. Try again.");
      return;
    }
    const replaced = await replaceToday();
    toast({
      title: changing ? "Backup password changed" : "Backup password set",
      description: `New backup files open only with it.${replaced ? " Today’s file in your folder uses it too." : ""} Older files stay as they are.`,
      tone: "success",
      duration: 9000,
    });
    onSaved();
  };

  const type = show ? "text" : "password";
  return (
    <form onSubmit={(event) => void save(event)} className="space-y-3">
      <p role="note" className="rounded-2xl border border-warn/30 bg-warn/[0.07] px-3.5 py-3 text-xs font-semibold leading-relaxed text-warn">{LOST_TEXT}</p>
      <div>
        <label htmlFor={`${id}-new`} className="text-xs font-semibold text-ink">New password</label>
        <Input id={`${id}-new`} type={type} autoFocus autoComplete="new-password" autoCapitalize="none" spellCheck={false} maxLength={PASSWORD_MAX_LENGTH} value={password} onChange={(event) => setPassword(event.target.value)} className={fieldClass} aria-describedby={`${id}-problem`} />
      </div>
      <div>
        <label htmlFor={`${id}-again`} className="text-xs font-semibold text-ink">Type it again</label>
        <Input id={`${id}-again`} type={type} autoComplete="new-password" autoCapitalize="none" spellCheck={false} maxLength={PASSWORD_MAX_LENGTH} value={again} onChange={(event) => setAgain(event.target.value)} className={fieldClass} aria-describedby={`${id}-problem`} />
      </div>
      <ShowPassword show={show} onChange={setShow} />
      <label className="flex min-h-11 items-center gap-2.5 text-xs font-semibold text-ink">
        <input type="checkbox" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} className="h-5 w-5 shrink-0 accent-accent" />
        I understand: a lost password means a lost backup
      </label>
      <p id={`${id}-problem`} role="alert" className="text-xs font-semibold text-warn empty:hidden">{problem}</p>
      <p className="text-[11px] leading-relaxed text-muted">
        {changing ? "Files made before now still need the old password. " : "Files saved before now stay open to anyone who has them, so delete the ones you do not need. "}
        The date and a random device mark can be read without the password. A damaged file with a password cannot be partly recovered.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : changing ? "Change password" : "Set password"}</Button>
      </div>
    </form>
  );
}

/** Sets, changes, or removes the password for new backup files. */
export function BackupPasswordPanel({ disabled }: { disabled: boolean }) {
  const state = useBackupPassword();
  const { toast } = useToast();
  const [dialog, setDialog] = React.useState<"set" | "remove" | null>(null);
  if (state === undefined) return null;
  const close = () => setDialog(null);
  const buttonClass = "h-11 px-3 text-xs";
  return (
    <div role="group" aria-label="Backup password" className={cn("mt-3.5 rounded-2xl border px-3.5 py-3", state === "lost" ? "border-warn/30 bg-warn/[0.07]" : "border-line/70 bg-canvas/30")}>
      <p className={cn("text-xs font-bold", state === "lost" ? "text-warn" : "text-ink")}>Backup password{state === "on" ? " is on" : ""}</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">
        {state === "unavailable"
          ? "This browser cannot lock backup files."
          : state === "on"
            ? "New backup files open only with your password. If you lose it, those backups are lost. This browser saves new files without asking for it."
            : state === "lost"
              ? "This browser lost the key for your password, so no new backup is saved. Set the password again, or stop using one."
              : "Anyone who has a backup file can read it. Set a password so that files open only with it. A lost password means a lost backup."}
      </p>
      {state === "unavailable" ? null : (
        <div className={cn("mt-2 grid gap-2", state !== "off" && "grid-cols-2")}>
          <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={() => setDialog("set")} className={buttonClass}>
            {state === "on" ? "Change password" : "Set a password"}
          </Button>
          {state !== "off" ? <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setDialog("remove")} className={buttonClass}>Stop using it</Button> : null}
        </div>
      )}
      <Modal open={dialog === "set"} onClose={close} title={state === "on" ? "Change the backup password" : "Set a backup password"}>
        {dialog === "set" ? <PasswordForm changing={state === "on"} onCancel={close} onSaved={close} /> : null}
      </Modal>
      <Modal
        open={dialog === "remove"}
        onClose={close}
        title="Stop using a password?"
        description="New backup files can then be read by anyone who has them. Files that already have a password still need it, so do not forget it."
        footer={
          <>
            <Button variant="ghost" onClick={close}>Keep the password</Button>
            <Button variant="danger" onClick={() => {
              close();
              void backupPasswordStore.remove().then((removed) => toast(
                removed
                  ? { title: "New backups have no password", description: "Older files still need the password they were made with.", tone: "success" }
                  : { title: "Could not change that", description: "Browser storage blocked the change. Try again.", tone: "danger" },
              ));
            }}>Stop using it</Button>
          </>
        }
      />
    </div>
  );
}

export interface LockedFile {
  name: string;
  file: ProtectedBackup;
}

/** Asks for the password of one file. Nothing is read into the app until it fits. */
export function PasswordPrompt({ locked, onClose, onOpened, onDamaged }: {
  locked: LockedFile | null;
  onClose: () => void;
  onOpened: (text: string) => void;
  onDamaged: () => void;
}) {
  return (
    <Modal open={locked !== null} onClose={onClose} title="This backup has a password" description={locked ? `Type the password that ${locked.name} was made with. Nothing changes until you confirm the next step.` : ""}>
      {locked ? <PromptForm locked={locked} onClose={onClose} onOpened={onOpened} onDamaged={onDamaged} /> : null}
    </Modal>
  );
}

function PromptForm({ locked, onClose, onOpened, onDamaged }: { locked: LockedFile; onClose: () => void; onOpened: (text: string) => void; onDamaged: () => void }) {
  const [password, setPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const active = React.useRef(true);
  const id = React.useId();
  React.useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const open = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!password) {
      setProblem("Type the password first.");
      return;
    }
    setBusy(true);
    const result: OpenedBackup = await backupPasswordStore.openWithPassword(locked.file, password).catch(() => ({ ok: false, reason: "damaged" }));
    // Closed while it was opening: the person no longer wants it.
    if (!active.current) return;
    setBusy(false);
    if (result.ok) onOpened(result.text);
    else if (result.reason === "damaged") onDamaged();
    else {
      setProblem("That password does not open this file. Check capital letters, then try again. Nothing changed.");
      inputRef.current?.select();
    }
  };

  return (
    <form onSubmit={(event) => void open(event)} className="space-y-3">
      <div>
        <label htmlFor={id} className="text-xs font-semibold text-ink">Password</label>
        <Input ref={inputRef} id={id} type={show ? "text" : "password"} autoFocus autoComplete="current-password" autoCapitalize="none" spellCheck={false} value={password} onChange={(event) => setPassword(event.target.value)} className={fieldClass} aria-invalid={problem !== null} aria-describedby={`${id}-problem`} />
      </div>
      <ShowPassword show={show} onChange={setShow} />
      <p id={`${id}-problem`} role="alert" className="text-xs font-semibold text-warn empty:hidden">{problem}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Opening…" : "Open backup"}</Button>
      </div>
    </form>
  );
}
