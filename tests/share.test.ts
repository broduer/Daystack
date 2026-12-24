import { describe, expect, it, vi } from "vitest";
import {
  MAX_IMAGE_BYTES,
  MAX_SHARE_TEXT_CHARS,
  SHARE_CACHE_NAME,
  SHARE_IMAGE_KEY,
  SHARE_META_KEY,
  buildShareText,
  getClipboardImageFile,
  prepareImageAttachment,
  sharedTextFromSearch,
  takeSharedPayload,
  type ShareCache,
  type ShareCacheStorage,
} from "@/lib/share";
import { GET as shareTargetGet, POST as shareTargetPost } from "@/app/share-target/route";

function imageFile(type = "image/png", size = 1024, name = "receipt.png"): File {
  return new File([new Uint8Array(size)], name, { type });
}

function fakeCacheStorage(entries: Record<string, Response>): { storage: ShareCacheStorage; remaining: () => string[] } {
  const store = new Map(Object.entries(entries));
  const cache: ShareCache = {
    match: async (key) => {
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    delete: async (key) => store.delete(key),
  };
  const storage: ShareCacheStorage = {
    open: async () => cache,
  };
  return { storage, remaining: () => [...store.keys()] };
}

describe("share payload parsing", () => {
  it("prefers shared text, falls back to title, and appends an unmentioned URL", () => {
    expect(buildShareText({ title: "Electric bill", text: "Electric bill $142 due Friday", url: "" })).toBe(
      "Electric bill $142 due Friday",
    );
    expect(buildShareText({ title: "Milk expires tomorrow", text: "", url: null })).toBe(
      "Milk expires tomorrow",
    );
    expect(buildShareText({ title: "Receipt", text: "Milk $4.50", url: "https://example.com/receipt" })).toBe(
      "Milk $4.50\nhttps://example.com/receipt",
    );
    expect(buildShareText({ text: "See https://example.com", url: "https://example.com" })).toBe(
      "See https://example.com",
    );
    expect(buildShareText({ title: "  ", text: "\n", url: "" })).toBe("");
  });

  it("caps shared text at the parser limit", () => {
    const long = "a".repeat(MAX_SHARE_TEXT_CHARS + 50);
    expect(buildShareText({ text: long })).toHaveLength(MAX_SHARE_TEXT_CHARS);
  });

  it("reads shared notes from Dump query parameters", () => {
    expect(
      sharedTextFromSearch(
        "?shareTitle=Electric+bill&shareText=Electric+bill+%24142+due+Friday&shareUrl=https%3A%2F%2Fexample.com",
      ),
    ).toBe("Electric bill $142 due Friday\nhttps://example.com");
    expect(sharedTextFromSearch(new URLSearchParams("shareText=Milk+expires+tomorrow"))).toBe(
      "Milk expires tomorrow",
    );
    expect(sharedTextFromSearch("?other=1")).toBe("");
  });
});

describe("clipboard image paste", () => {
  it("finds an image file in clipboard items", () => {
    const pasted = imageFile("image/png", 128, "Screenshot 2026-12-24.png");
    const file = getClipboardImageFile({
      items: [
        { kind: "string", type: "text/plain", getAsFile: () => null },
        { kind: "file", type: "text/html", getAsFile: () => null },
        { kind: "file", type: "image/png", getAsFile: () => pasted },
      ],
    });
    expect(file).toBe(pasted);
  });

  it("falls back to clipboard files and ignores non-images", () => {
    const pasted = imageFile("image/jpeg", 256, "receipt.jpg");
    expect(getClipboardImageFile({ files: [new File(["x"], "note.txt", { type: "text/plain" }), pasted] })).toBe(pasted);
    expect(getClipboardImageFile({ items: [{ kind: "file", type: "text/plain", getAsFile: () => null }] })).toBeNull();
    expect(getClipboardImageFile(null)).toBeNull();
  });

  it("prepares a pasted image for review", async () => {
    const pasted = imageFile("image/png", 512, "screenshot.png");
    const read = vi.fn(async () => "data:image/png;base64,iVBORw0KGgo=");
    const result = await prepareImageAttachment(pasted, { read, decode: async () => true });
    expect(result).toEqual({
      ok: true,
      image: { dataUrl: "data:image/png;base64,iVBORw0KGgo=", name: "screenshot.png" },
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("gives a clear error for a broken image", async () => {
    const pasted = imageFile("image/png", 512, "broken.png");

    const badData = await prepareImageAttachment(pasted, {
      read: async () => "data:text/plain;base64,bm90IGFuIGltYWdl",
      decode: async () => true,
    });
    expect(badData).toEqual({
      ok: false,
      title: "That image looks broken",
      description: "The file does not contain image data. Try a different photo.",
    });

    const cannotDecode = await prepareImageAttachment(pasted, {
      read: async () => "data:image/png;base64,AAAA",
      decode: async () => false,
    });
    expect(cannotDecode.ok).toBe(false);
    if (!cannotDecode.ok) {
      expect(cannotDecode.title).toBe("That image looks broken");
      expect(cannotDecode.description).toContain("browser could not display it");
    }

    const unreadable = await prepareImageAttachment(pasted, {
      read: async () => {
        throw new Error("read failed");
      },
    });
    expect(unreadable).toEqual({
      ok: false,
      title: "Could not read that photo",
      description: "Try a different file.",
    });

    const empty = await prepareImageAttachment(imageFile("image/png", 0, "empty.png"), {
      read: async () => "data:image/png;base64,AAAA",
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.title).toBe("That image is empty");

    const wrongType = await prepareImageAttachment(imageFile("application/pdf", 512, "bill.pdf"));
    expect(wrongType.ok).toBe(false);
    if (!wrongType.ok) expect(wrongType.title).toBe("That file is not an image");

    const tooLarge = await prepareImageAttachment(imageFile("image/png", MAX_IMAGE_BYTES + 1), {
      read: async () => "data:image/png;base64,AAAA",
    });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.title).toBe("That photo is too large");
  });
});

describe("service worker share payload", () => {
  it("returns text and a saved image, then clears the cache", async () => {
    const { storage, remaining } = fakeCacheStorage({
      [SHARE_META_KEY]: new Response(
        JSON.stringify({
          title: "Receipt",
          text: "Milk $4.50",
          url: "https://example.com/receipt",
          hasImage: true,
          imageName: "shared-receipt.png",
        }),
        { headers: { "Content-Type": "application/json" } },
      ),
      [SHARE_IMAGE_KEY]: new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: { "Content-Type": "image/png" },
      }),
    });
    const payload = await takeSharedPayload({
      cacheStorage: storage,
      read: async () => "data:image/png;base64,iVBORw0KGgo=",
      decode: async () => true,
    });
    expect(payload).toEqual({
      text: "Milk $4.50\nhttps://example.com/receipt",
      image: { dataUrl: "data:image/png;base64,iVBORw0KGgo=", name: "shared-receipt.png" },
      error: null,
    });
    expect(remaining()).toEqual([]);
    expect(await takeSharedPayload({ cacheStorage: storage })).toBeNull();
    expect(SHARE_CACHE_NAME).toBe("daystack-share-v1");
  });

  it("reports a broken shared image and passes through worker errors", async () => {
    const { storage } = fakeCacheStorage({
      [SHARE_META_KEY]: new Response(
        JSON.stringify({ hasImage: true, imageName: "broken.png", error: "Photo is over 6 MB." }),
        { headers: { "Content-Type": "application/json" } },
      ),
      [SHARE_IMAGE_KEY]: new Response(new Uint8Array([1, 2, 3]), {
        headers: { "Content-Type": "image/png" },
      }),
    });
    const payload = await takeSharedPayload({
      cacheStorage: storage,
      read: async () => "data:image/png;base64,AAAA",
      decode: async () => false,
    });
    expect(payload?.image).toBeNull();
    expect(payload?.error).toContain("That image looks broken");
    expect(payload?.text).toBe("");
  });

  it("returns null when no share is waiting", async () => {
    const { storage } = fakeCacheStorage({});
    expect(await takeSharedPayload({ cacheStorage: storage })).toBeNull();
  });
});

describe("server share-target fallback", () => {
  function shareRequest(fields: Record<string, string>, image?: File): Request {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    if (image) form.set("image", image);
    return new Request("http://localhost/share-target", { method: "POST", body: form });
  }

  it("redirects GET /share-target to Dump", async () => {
    const response = await shareTargetGet(new Request("http://localhost/share-target"));
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/dump");
  });

  it("passes a text share through the redirect to Dump", async () => {
    const response = await shareTargetPost(
      shareRequest({ title: "Electric bill", text: "Electric bill $142 due Friday", url: "https://example.com/bill" }),
    );
    expect(response.status).toBe(303);
    const target = new URL(response.headers.get("location")!);
    expect(target.pathname).toBe("/dump");
    expect(target.searchParams.get("shareTitle")).toBe("Electric bill");
    expect(target.searchParams.get("shareText")).toBe("Electric bill $142 due Friday");
    expect(target.searchParams.get("shareUrl")).toBe("https://example.com/bill");
    expect(target.searchParams.get("shareError")).toBeNull();
  });

  it("keeps the caption and note when a photo share hits the server fallback", async () => {
    const image = new File([new Uint8Array([137, 80, 78, 71])], "receipt.png", { type: "image/png" });
    const response = await shareTargetPost(
      shareRequest({ text: "Receipt from corner shop", url: "https://example.com" }, image),
    );
    expect(response.status).toBe(303);
    const target = new URL(response.headers.get("location")!);
    expect(target.pathname).toBe("/dump");
    expect(target.searchParams.get("shareError")).toBe("photo");
    expect(target.searchParams.get("shareText")).toBe("Receipt from corner shop");
    expect(target.searchParams.get("shareUrl")).toBe("https://example.com");
  });

  it("marks a photo-only share with the photo fallback and an empty share as a read error", async () => {
    const image = new File([new Uint8Array([137, 80, 78, 71])], "receipt.png", { type: "image/png" });
    const photoResponse = await shareTargetPost(shareRequest({}, image));
    const photoTarget = new URL(photoResponse.headers.get("location")!);
    expect(photoTarget.searchParams.get("shareError")).toBe("photo");
    expect(photoTarget.searchParams.get("shareText")).toBeNull();

    const emptyResponse = await shareTargetPost(shareRequest({}));
    const emptyTarget = new URL(emptyResponse.headers.get("location")!);
    expect(emptyTarget.searchParams.get("shareError")).toBe("read");
  });
});
