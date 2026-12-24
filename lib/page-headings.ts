/** Route headings rendered by the boot screen so every page response has its real h1. */
export const PAGE_HEADINGS: Record<string, string> = {
  "/": "Today.",
  "/dump": "Get it out of your head.",
  "/pantry": "Use it before you lose it.",
  "/vault": "Bills and renewals, counted down.",
  "/week": "Seven days, one calm plan.",
  "/search": "Every card, one search box.",
  "/settings": "Reminders, sorted.",
};

export function pageHeadingForPath(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, "") || "/";
  return PAGE_HEADINGS[clean] ?? null;
}
