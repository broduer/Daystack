/**
 * Backup files that only open with a password. The whole backup is encrypted
 * with AES-GCM. Only the date and the random device mark can be read without
 * the password, so the folder list can sort the files.
 */
export const PROTECTED_BACKUP_VERSION = 1;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;
/** Slow on purpose, so guessing many passwords takes long. */
export const PASSWORD_ROUNDS = 600_000;
// A file cannot ask for so many rounds that the device hangs, or so few that the password is weak.
const ROUNDS_RANGE = [100_000, 2_000_000] as const;
const CHECK_TEXT = "daystack";

/** What this device keeps to lock new files: never the password itself. */
export interface BackupKey {
  key: CryptoKey;
  /** Base64. */
  salt: string;
  rounds: number;
}

export interface ProtectedBackup {
  exportedAt: string;
  device: string | null;
  salt: string;
  rounds: number;
  /** A short known text, which tells a wrong password from a damaged file. */
  check: { iv: string; data: string };
  content: { iv: string; data: string };
}

export type OpenedBackup = { ok: true; text: string } | { ok: false; reason: "password" | "damaged" };

const MARK = /^\s*\{\s*"daystackProtected"\s*:/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function isProtectedBackup(text: string): boolean {
  return MARK.test(text);
}

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 8192) text += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return btoa(text);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

const isBase64 = (value: unknown): value is string => typeof value === "string" && value.length % 4 === 0 && BASE64.test(value);
const byteLength = (value: string) => (value.length / 4) * 3 - (value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0);

function readSealed(value: unknown): { iv: string; data: string } | null {
  const { iv, data } = (value ?? {}) as { iv?: unknown; data?: unknown };
  return isBase64(iv) && byteLength(iv) === 12 && isBase64(data) && byteLength(data) >= 16 ? { iv, data } : null;
}

/** The parts of a protected file. "newer" was made by a later Daystack; "damaged" is cut off or changed. */
export function readProtectedBackup(raw: string): ProtectedBackup | "newer" | "damaged" {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return "damaged";
  }
  const version = value.daystackProtected;
  if (typeof version === "number" && version > PROTECTED_BACKUP_VERSION) return "newer";
  const { exportedAt, device = null, salt, rounds } = value;
  const check = readSealed(value.check);
  const content = readSealed(value.content);
  if (
    version !== PROTECTED_BACKUP_VERSION || !check || !content ||
    typeof exportedAt !== "string" || Number.isNaN(Date.parse(exportedAt)) ||
    !(device === null || typeof device === "string") ||
    !isBase64(salt) || byteLength(salt) !== 16 ||
    typeof rounds !== "number" || !Number.isInteger(rounds) || rounds < ROUNDS_RANGE[0] || rounds > ROUNDS_RANGE[1]
  ) return "damaged";
  return { exportedAt, device, salt, rounds, check, content };
}

/** The same password typed on two keyboards can differ in how it stores "é". */
const passwordBytes = (password: string) => new TextEncoder().encode(password.normalize("NFKC"));

async function deriveKey(password: string, salt: string, rounds: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", passwordBytes(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: fromBase64(salt), iterations: rounds },
    base,
    { name: "AES-GCM", length: 256 },
    // The key cannot be read back out of the browser.
    false,
    ["encrypt", "decrypt"],
  );
}

export async function createBackupKey(password: string): Promise<BackupKey> {
  const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
  return { key: await deriveKey(password, salt, PASSWORD_ROUNDS), salt, rounds: PASSWORD_ROUNDS };
}

export async function keyForFile(password: string, file: ProtectedBackup): Promise<BackupKey> {
  return { key: await deriveKey(password, file.salt, file.rounds), salt: file.salt, rounds: file.rounds };
}

/** The readable parts are sealed in too, so a changed date or device mark does not open. */
function options(iv: Uint8Array<ArrayBuffer>, part: "check" | "content", file: Pick<ProtectedBackup, "exportedAt" | "device" | "salt" | "rounds">) {
  // The check covers only the key, so a changed header reads as damage and not as a wrong password.
  const sealed = part === "check" ? [part] : [part, file.exportedAt, file.device, file.salt, file.rounds];
  return { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(JSON.stringify(sealed)) };
}

async function seal(key: CryptoKey, text: string, part: "check" | "content", file: Parameters<typeof options>[2]) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(options(iv, part, file), key, new TextEncoder().encode(text));
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

/**
 * Locks a backup made by `serializeBackup`. The first key is not "version", so
 * an older Daystack does not take the file for a normal backup, and its folder
 * tidy never deletes it.
 */
export async function protectBackup(text: string, { key, salt, rounds }: BackupKey, header: { exportedAt: string; device: string | null }): Promise<string> {
  const file = { ...header, salt, rounds };
  return JSON.stringify({
    daystackProtected: PROTECTED_BACKUP_VERSION,
    exportedAt: header.exportedAt,
    ...(header.device ? { device: header.device } : {}),
    note: "This Daystack backup needs its password. Open it with Restore in Daystack.",
    salt,
    rounds,
    check: await seal(key, CHECK_TEXT, "check", file),
    content: await seal(key, text, "content", file),
  }, null, 2);
}

export async function openProtectedBackup(file: ProtectedBackup, { key }: Pick<BackupKey, "key">): Promise<OpenedBackup> {
  const open = async (part: "check" | "content") =>
    new TextDecoder().decode(await crypto.subtle.decrypt(options(fromBase64(file[part].iv), part, file), key, fromBase64(file[part].data)));
  const checked = await open("check").then((text) => text === CHECK_TEXT, () => false);
  try {
    return { ok: true, text: await open("content") };
  } catch {
    return { ok: false, reason: checked ? "damaged" : "password" };
  }
}

/** What to fix before a new password can be used, or null when it is fine. */
export function passwordProblem(password: string, again: string): string | null {
  if (password.trim().length === 0) return "Type a password.";
  if (password.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters. A few words in a row work well.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (password !== again) return "The two passwords are not the same.";
  return null;
}
