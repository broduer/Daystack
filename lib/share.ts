export const MAX_SHARE_TEXT_CHARS = 8000;
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
export const SHARE_CACHE_NAME = "daystack-share-v1";
export const SHARE_META_KEY = "/__daystack-share-meta__";
export const SHARE_IMAGE_KEY = "/__daystack-share-image__";

export interface ShareTextInput {
  title?: string | null;
  text?: string | null;
  url?: string | null;
}

export interface ImageAttachment {
  dataUrl: string;
  name: string;
}

export type PreparedImage =
  | { ok: true; image: ImageAttachment }
  | { ok: false; title: string; description: string };

export interface ShareMeta extends ShareTextInput {
  imageName?: string | null;
  hasImage?: boolean;
  error?: string | null;
}

export interface SharedPayload {
  text: string;
  image: ImageAttachment | null;
  error: string | null;
}

export interface ClipboardItemLike {
  kind?: string;
  type?: string;
  getAsFile?: () => File | null;
}

export interface ClipboardLike {
  items?: ArrayLike<ClipboardItemLike> | null;
  files?: ArrayLike<File> | null;
}

export interface ImageInputLike {
  name?: string;
  type: string;
  size: number;
}

export interface ImageReadOptions {
  read?: () => Promise<string>;
  decode?: (dataUrl: string) => Promise<boolean>;
  maxBytes?: number;
}

export interface ShareCache {
  match(key: string): Promise<Response | undefined>;
  delete(key: string): Promise<boolean>;
}

export interface ShareCacheStorage {
  open(name: string): Promise<ShareCache>;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Joins the shared title, text, and URL into one note, with the note text as the priority. */
export function buildShareText(input: ShareTextInput): string {
  const title = clean(input.title);
  const text = clean(input.text);
  const url = clean(input.url);
  const body = text || title;
  const lines: string[] = [];
  if (body) lines.push(body);
  if (url && !body.includes(url)) lines.push(url);
  return lines.join("\n").slice(0, MAX_SHARE_TEXT_CHARS).trim();
}

/** Reads a shared note from Dump query parameters, used when the server receives a share. */
export function sharedTextFromSearch(search: string | URLSearchParams): string {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  return buildShareText({
    title: params.get("shareTitle"),
    text: params.get("shareText"),
    url: params.get("shareUrl"),
  });
}

/** Finds the first pasted image file in clipboard items or files. */
export function getClipboardImageFile(data: ClipboardLike | null | undefined): File | null {
  if (!data) return null;
  const items = data.items ? Array.from(data.items) : [];
  for (const item of items) {
    if ((item.kind === "file" || !item.kind) && item.type?.startsWith("image/") && typeof item.getAsFile === "function") {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  const files = data.files ? Array.from(data.files) : [];
  return files.find((file) => file.type.startsWith("image/")) ?? null;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(blob);
  });
}

function browserDecode(dataUrl: string): Promise<boolean> {
  if (typeof Image === "undefined") return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (valid: boolean) => {
      if (settled) return;
      settled = true;
      resolve(valid);
    };
    const image = new Image();
    image.onload = () => finish(image.naturalWidth > 0 && image.naturalHeight > 0);
    image.onerror = () => finish(false);
    image.src = dataUrl;
    setTimeout(() => finish(false), 5000);
  });
}

function invalidImage(title: string, description: string): PreparedImage {
  return { ok: false, title, description };
}

/** Validates and reads a pasted, uploaded, or shared image before it goes to review. */
export async function prepareImageAttachment(
  file: ImageInputLike & Blob,
  options: ImageReadOptions = {},
): Promise<PreparedImage> {
  if (!file || !file.type || !file.type.startsWith("image/")) {
    return invalidImage("That file is not an image", "Add a JPG, PNG, WebP, or HEIC photo.");
  }
  if (file.size <= 0) {
    return invalidImage("That image is empty", "Choose a photo that has picture data.");
  }
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  if (file.size > maxBytes) {
    return invalidImage("That photo is too large", "Use a photo under 6 MB so parsing stays fast.");
  }
  let dataUrl = "";
  try {
    dataUrl = await (options.read ? options.read() : blobToDataUrl(file));
  } catch {
    return invalidImage("Could not read that photo", "Try a different file.");
  }
  if (typeof dataUrl !== "string" || !/^data:image\/[a-z0-9.+-]+;base64,/i.test(dataUrl)) {
    return invalidImage("That image looks broken", "The file does not contain image data. Try a different photo.");
  }
  const skipDecode = !options.decode && /^image\/(?:heic|heif)$/i.test(file.type);
  if (!skipDecode) {
    let valid = false;
    try {
      valid = await (options.decode ?? browserDecode)(dataUrl);
    } catch {
      valid = false;
    }
    if (!valid) {
      return invalidImage("That image looks broken", "Your browser could not display it. Try a different photo.");
    }
  }
  return { ok: true, image: { dataUrl, name: file.name?.trim() || "Photo" } };
}

export interface SharedPayloadDeps {
  cacheStorage?: ShareCacheStorage;
  read?: () => Promise<string>;
  decode?: (dataUrl: string) => Promise<boolean>;
}

/** Takes and clears a share payload saved by the service worker, if one is waiting. */
export async function takeSharedPayload(deps: SharedPayloadDeps = {}): Promise<SharedPayload | null> {
  const storage =
    deps.cacheStorage ??
    (typeof caches !== "undefined" ? (caches as unknown as ShareCacheStorage) : undefined);
  if (!storage) return null;
  let cache: ShareCache;
  try {
    cache = await storage.open(SHARE_CACHE_NAME);
  } catch {
    return null;
  }
  const metaResponse = await cache.match(SHARE_META_KEY);
  const imageResponse = await cache.match(SHARE_IMAGE_KEY);
  if (!metaResponse && !imageResponse) return null;
  if (metaResponse) await cache.delete(SHARE_META_KEY);
  if (imageResponse) await cache.delete(SHARE_IMAGE_KEY);

  let meta: ShareMeta = {};
  if (metaResponse) {
    try {
      meta = (await metaResponse.json()) as ShareMeta;
    } catch {
      meta = {};
    }
  }
  const text = buildShareText(meta);
  let image: ImageAttachment | null = null;
  let error = typeof meta.error === "string" && meta.error.trim() ? meta.error.trim() : null;

  if (imageResponse) {
    try {
      const blob = await imageResponse.blob();
      const type = blob.type || "image/png";
      const name = clean(meta.imageName) || "Shared image";
      const file = new File([blob], name, { type });
      const prepared = await prepareImageAttachment(file, {
        read: deps.read,
        decode: deps.decode,
      });
      if (prepared.ok) image = prepared.image;
      else error = `${prepared.title}: ${prepared.description}`;
    } catch {
      error = "Could not read the shared photo. Try pasting it instead.";
    }
  }

  if (!text && !image && !error) return null;
  return { text, image, error };
}
