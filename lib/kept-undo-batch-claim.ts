import type { KeptUndoStorage } from "./kept-undo";

export const UNDO_ALL_CLAIM_STORAGE_KEY = "daystack:undo-all-claim:v1";
export const UNDO_ALL_CLAIM_TTL_MS = 8_000;

type ClaimStorage = Pick<KeptUndoStorage, "getItem" | "setItem" | "removeItem">;

export interface UndoAllClaim {
  owner: string;
  expiresAt: number;
}

export type AcquireUndoAllClaimResult =
  | { acquired: true }
  | { acquired: false; expiresAt: number };

/** One id per tab for the lifetime of the page. */
export function createUndoAllClaimOwner(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `tab-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

function parseClaim(raw: string | null): UndoAllClaim | null {
  if (raw === null) return null;
  try {
    const file = JSON.parse(raw) as {
      version?: unknown;
      owner?: unknown;
      expiresAt?: unknown;
    };
    if (
      file.version !== 1 ||
      typeof file.owner !== "string" ||
      file.owner.length === 0 ||
      typeof file.expiresAt !== "number" ||
      !Number.isFinite(file.expiresAt)
    ) {
      return null;
    }
    return { owner: file.owner, expiresAt: file.expiresAt };
  } catch {
    return null;
  }
}

/** Reads the live batch claim. Expired or malformed claims are removed. */
export function readUndoAllClaim(storage: ClaimStorage | null, nowMs: number): UndoAllClaim | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const claim = parseClaim(raw);
  if (claim === null || claim.expiresAt <= nowMs) {
    try {
      storage.removeItem(UNDO_ALL_CLAIM_STORAGE_KEY);
    } catch {
      // Storage may be blocked; no claim is held.
    }
    return null;
  }
  return claim;
}

/**
 * Claims the batch slot for one short window. Another live owner blocks the
 * claim; the same owner can take the claim again. Returns the blocking claim
 * end time when another tab owns it.
 */
export function acquireUndoAllClaim(
  storage: ClaimStorage | null,
  owner: string,
  nowMs: number,
  ttlMs: number = UNDO_ALL_CLAIM_TTL_MS,
): AcquireUndoAllClaimResult {
  if (!storage) return { acquired: true };
  const current = readUndoAllClaim(storage, nowMs);
  if (current !== null && current.owner !== owner) {
    return { acquired: false, expiresAt: current.expiresAt };
  }
  try {
    storage.setItem(
      UNDO_ALL_CLAIM_STORAGE_KEY,
      JSON.stringify({ version: 1, owner, expiresAt: nowMs + ttlMs }),
    );
  } catch {
    // Storage may be blocked; the batch still runs on this screen.
  }
  return { acquired: true };
}

export type UndoAllClaimRun<T> =
  | { ran: true; value: T }
  | { ran: false; expiresAt: number };

/**
 * One claim flow for every batch action: take the short-lived claim, run the
 * synchronous work only when this tab owns it, and always release it after.
 */
export function runWithUndoAllClaim<T>(
  storage: ClaimStorage | null,
  owner: string,
  nowMs: number,
  run: () => T,
): UndoAllClaimRun<T> {
  const claim = acquireUndoAllClaim(storage, owner, nowMs);
  if (!claim.acquired) return { ran: false, expiresAt: claim.expiresAt };
  try {
    return { ran: true, value: run() };
  } finally {
    releaseUndoAllClaim(storage, owner);
  }
}

/** Removes the claim only when this owner still holds it. */
export function releaseUndoAllClaim(storage: ClaimStorage | null, owner: string): void {
  if (!storage) return;
  let raw: string | null = null;
  try {
    raw = storage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY);
  } catch {
    return;
  }
  const claim = parseClaim(raw);
  if (claim === null || claim.owner !== owner) return;
  try {
    storage.removeItem(UNDO_ALL_CLAIM_STORAGE_KEY);
  } catch {
    // Storage may be blocked; the claim expires on its own.
  }
}
