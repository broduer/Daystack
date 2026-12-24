import { NextResponse } from "next/server";

/** Online fallback when a browser shares to Daystack before the service worker controls the page. */
export async function GET(request: Request) {
  return NextResponse.redirect(new URL("/dump", request.url), 303);
}

export async function POST(request: Request) {
  const target = new URL("/dump", request.url);
  try {
    const form = await request.formData();
    const image = form.get("image");
    const hasImage = Boolean(image && typeof image !== "string" && image.size > 0);
    const title = typeof form.get("title") === "string" ? (form.get("title") as string) : "";
    const text = typeof form.get("text") === "string" ? (form.get("text") as string) : "";
    const url = typeof form.get("url") === "string" ? (form.get("url") as string) : "";
    const hasText = Boolean(title.trim() || text.trim() || url.trim());

    if (hasText) {
      target.searchParams.set("shareTitle", title);
      target.searchParams.set("shareText", text);
      target.searchParams.set("shareUrl", url);
    }
    if (hasImage) {
      // Keep any caption or note; Dump shows the photo message and still sends the text to review.
      target.searchParams.set("shareError", "photo");
    } else if (!hasText) {
      target.searchParams.set("shareError", "read");
    }
  } catch {
    target.searchParams.set("shareError", "read");
  }
  return NextResponse.redirect(target, 303);
}
