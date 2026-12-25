import type { Metadata, Viewport } from "next";
import "@fontsource-variable/manrope";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/fraunces/wght-italic.css";
import "./globals.css";
import { ToastProvider } from "@/components/ui/toast";
import { AppProvider } from "@/components/app-provider";
import { FocusProvider } from "@/components/focus-provider";
import { CalendarSettingsProvider } from "@/components/calendar-settings";
import { PwaProvider } from "@/components/pwa-provider";
import { AppShell } from "@/components/app-shell";
import { KeptUndoPreviewProvider } from "@/components/kept-undo-preview-dialog";

export const metadata: Metadata = {
  title: {
    default: "Daystack — Dump everything. Do the next thing.",
    template: "%s · Daystack",
  },
  description:
    "Daystack turns messy life admin into a calm, sorted stack. Dump text, a photo, or a voice note and get one clear next step for today.",
  applicationName: "Daystack",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    title: "Daystack",
    statusBarStyle: "black-translucent",
  },
  formatDetection: { telephone: false, email: false, address: false },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { url: "/icons/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: [{ url: "/icons/icon-192.png", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#080907",
  colorScheme: "dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh">
        <ToastProvider>
          <AppProvider>
            <KeptUndoPreviewProvider>
              <FocusProvider>
                <CalendarSettingsProvider>
                  <PwaProvider>
                    <AppShell>{children}</AppShell>
                  </PwaProvider>
                </CalendarSettingsProvider>
              </FocusProvider>
            </KeptUndoPreviewProvider>
          </AppProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
