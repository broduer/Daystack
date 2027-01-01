/** Copies plain text with the Clipboard API, then a legacy textarea fallback. */
export async function copyTextToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the legacy path below.
  }
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const area = document.createElement("textarea");
  // An open modal dialog makes the rest of the page inert, so the fallback field
  // must live inside the dialog to accept selection and copy there.
  const host = document.querySelector("dialog[open]") ?? document.body;
  try {
    area.value = value;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.position = "fixed";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    host.appendChild(area);
    area.focus();
    area.select();
    const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
    area.remove();
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
    return ok;
  } catch {
    area.remove();
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
    return false;
  }
}
