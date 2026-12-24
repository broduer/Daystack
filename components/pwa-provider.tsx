"use client";

import * as React from "react";
import { Download, Share, Smartphone } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

type Platform = "ios" | "android" | "mac-safari" | "desktop";

interface PwaContextValue {
  canInstall: boolean;
  isStandalone: boolean;
  install: () => Promise<void>;
}

const PwaContext = React.createContext<PwaContextValue | null>(null);

export function usePwa(): PwaContextValue {
  const context = React.useContext(PwaContext);
  if (!context) throw new Error("usePwa must be used inside PwaProvider");
  return context;
}

function detectPlatform(): Platform {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent;
  const isIos = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isIos) return "ios";
  if (/android/i.test(ua)) return "android";
  const isMac = /macintosh|mac os x/i.test(ua);
  const isSafari = /safari/i.test(ua) && !/chrome|chromium|crios|edg|firefox/i.test(ua);
  if (isMac && isSafari) return "mac-safari";
  return "desktop";
}

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const media = window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  return media || iosStandalone;
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] = React.useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = React.useState(false);
  const [instructionsOpen, setInstructionsOpen] = React.useState(false);
  const [platform, setPlatform] = React.useState<Platform>("desktop");
  const promptRef = React.useRef<BeforeInstallPromptEvent | null>(null);

  React.useEffect(() => {
    setPlatform(detectPlatform());
    setIsStandalone(detectStandalone());

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      const promptEvent = event as BeforeInstallPromptEvent;
      promptRef.current = promptEvent;
      setDeferredPrompt(promptEvent);
    };
    const onInstalled = () => {
      promptRef.current = null;
      setDeferredPrompt(null);
      setIsStandalone(true);
      setInstructionsOpen(false);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);

    const media = window.matchMedia("(display-mode: standalone)");
    const onDisplayChange = () => setIsStandalone(detectStandalone());
    media.addEventListener?.("change", onDisplayChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      media.removeEventListener?.("change", onDisplayChange);
    };
  }, []);

  // Register the service worker for offline support on the web build.
  React.useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    const protocol = window.location.protocol;
    if (protocol !== "https:" && protocol !== "http:") return;
    let cancelled = false;
    const register = async () => {
      try {
        await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      } catch (error) {
        if (!cancelled) console.warn("[daystack] Service worker registration failed.", error);
      }
    };
    window.addEventListener("load", register);
    if (document.readyState === "complete") void register();
    return () => {
      cancelled = true;
      window.removeEventListener("load", register);
    };
  }, []);

  const install = React.useCallback(async () => {
    const promptEvent = promptRef.current;
    if (!promptEvent) {
      setInstructionsOpen(true);
      return;
    }
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === "accepted") {
        setInstructionsOpen(false);
      }
      promptRef.current = null;
      setDeferredPrompt(null);
    } catch {
      setInstructionsOpen(true);
    }
  }, []);

  const value = React.useMemo<PwaContextValue>(
    () => ({ canInstall: Boolean(deferredPrompt), isStandalone, install }),
    [deferredPrompt, isStandalone, install],
  );

  return (
    <PwaContext.Provider value={value}>
      {children}
      <Modal
        open={instructionsOpen}
        onClose={() => setInstructionsOpen(false)}
        title="Install Daystack"
        description="Keep your stack one tap away. Installed copies open full screen and keep working offline."
        footer={
          <Button variant="primary" onClick={() => setInstructionsOpen(false)}>
            Got it
          </Button>
        }
      >
        <InstallSteps platform={platform} />
      </Modal>
    </PwaContext.Provider>
  );
}

function InstallSteps({ platform }: { platform: Platform }) {
  if (platform === "ios") {
    return (
      <ol className="space-y-3">
        <Step number={1} icon={<Share className="h-4 w-4" />}>
          Open Daystack in <span className="font-semibold text-ink">Safari</span>, then tap the Share button.
        </Step>
        <Step number={2} icon={<Smartphone className="h-4 w-4" />}>
          Scroll down and choose <span className="font-semibold text-ink">Add to Home Screen</span>.
        </Step>
        <Step number={3} icon={<Download className="h-4 w-4" />}>
          Tap <span className="font-semibold text-ink">Add</span>. Daystack appears as an app icon.
        </Step>
      </ol>
    );
  }
  if (platform === "mac-safari") {
    return (
      <ol className="space-y-3">
        <Step number={1} icon={<Share className="h-4 w-4" />}>
          In Safari on your Mac, open the <span className="font-semibold text-ink">File</span> menu.
        </Step>
        <Step number={2} icon={<Download className="h-4 w-4" />}>
          Choose <span className="font-semibold text-ink">Add to Dock</span>, then confirm.
        </Step>
      </ol>
    );
  }
  if (platform === "android") {
    return (
      <ol className="space-y-3">
        <Step number={1} icon={<Share className="h-4 w-4" />}>
          Open the browser menu in the top right corner.
        </Step>
        <Step number={2} icon={<Download className="h-4 w-4" />}>
          Tap <span className="font-semibold text-ink">Install app</span> or{" "}
          <span className="font-semibold text-ink">Add to Home screen</span>.
        </Step>
      </ol>
    );
  }
  return (
    <ol className="space-y-3">
      <Step number={1} icon={<Download className="h-4 w-4" />}>
        On desktop, look for the install icon in the address bar. In Chrome or Edge you can also open the browser menu
        and choose <span className="font-semibold text-ink">Install Daystack</span>.
      </Step>
      <Step number={2} icon={<Smartphone className="h-4 w-4" />}>
        On a phone, open the browser menu and choose <span className="font-semibold text-ink">Add to Home screen</span>.
      </Step>
    </ol>
  );
}

function Step({ number, icon, children }: { number: number; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 rounded-2xl border border-line bg-canvas/50 p-3.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/12 text-accent">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-faint">Step {number}</p>
        <p className="mt-0.5 text-sm leading-relaxed text-muted">{children}</p>
      </div>
    </li>
  );
}
