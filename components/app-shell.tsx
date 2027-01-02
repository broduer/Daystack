"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarDays,
  Command,
  Download,
  Inbox,
  ListTodo,
  Plus,
  Search as SearchIcon,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Utensils,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { BackupControls } from "@/components/backup-controls";
import { useDailyCopy } from "@/components/use-daily-copy";
import { useDamagedData } from "@/components/use-damaged-data";
import { CommandPalette } from "@/components/command-palette";
import { CardDeepLinkOpener } from "@/components/card-deep-link";
import { KeptUndoNotices } from "@/components/kept-undo-notices";
import { KeptUndoSkipNotice } from "@/components/kept-undo-skip-notice";
import { KeptUndoPendingNotice } from "@/components/kept-undo-pending-notice";
import { KeptUndoRecoveryNotice } from "@/components/kept-undo-recovery-notice";
import { DueReminderRunner } from "@/components/due-reminder-runner";
import { Logo, LogoMark } from "@/components/logo";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SafetyReplaceDialog } from "@/components/safety-replace-dialog";
import { useToast } from "@/components/ui/toast";
import { useApp } from "@/components/app-provider";
import { useShellDialogs } from "@/components/use-shell-dialogs";
import { usePwa } from "@/components/pwa-provider";
import { cn } from "@/lib/utils";
import { pageHeadingForPath } from "@/lib/page-headings";
import { isTypingTarget, navigationShortcutHref } from "@/lib/keyboard-shortcuts";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  isActive: (pathname: string) => boolean;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Today",
    icon: ListTodo,
    isActive: (pathname) => pathname === "/" || pathname === "/index.html",
  },
  {
    href: "/dump",
    label: "Dump",
    icon: Inbox,
    isActive: (pathname) => pathname === "/dump" || pathname.startsWith("/dump/"),
  },
  {
    href: "/pantry",
    label: "Pantry",
    icon: Utensils,
    isActive: (pathname) => pathname === "/pantry" || pathname.startsWith("/pantry/"),
  },
  {
    href: "/vault",
    label: "Vault",
    icon: Wallet,
    isActive: (pathname) => pathname === "/vault" || pathname.startsWith("/vault/"),
  },
  {
    href: "/week",
    label: "Week",
    icon: CalendarDays,
    isActive: (pathname) => pathname === "/week" || pathname.startsWith("/week/"),
  },
  {
    href: "/search",
    label: "Search",
    icon: SearchIcon,
    isActive: (pathname) => pathname === "/search" || pathname.startsWith("/search/"),
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { items, hydrated, loadDemo, resetAll, safetyUndo } = useApp();
  const { toast } = useToast();
  const { isStandalone, install, canInstall } = usePwa();
  const navRef = React.useRef<HTMLElement>(null);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [paletteShortcuts, setPaletteShortcuts] = React.useState(false);
  const hasData = items.length > 0;
  const push = React.useCallback((href: string) => router.push(href), [router]);
  const {
    demoDialogOpen,
    clearDialogOpen,
    replaceSafetyDialogOpen,
    replaceSafetyAction,
    closeDialog,
    loadDemoNow,
    handleDemoClick,
    openClearDialog,
    confirmClear,
    confirmReplaceSafety,
  } = useShellDialogs({
    hydrated,
    hasData,
    pathname,
    push,
    loadDemo,
    resetAll,
    toast,
    safetyUndo,
  });

  const dailyCopy = useDailyCopy();
  const offeredCopyRef = React.useRef(false);
  const offerCopy = Boolean(dailyCopy?.held);
  React.useEffect(() => {
    if (!offerCopy || offeredCopyRef.current) return;
    offeredCopyRef.current = true;
    toast({
      title: "A daily copy of your data is ready",
      description: "Your saved cards could not be found when the app opened. Review the copy under Backup on the Week screen.",
      duration: 9000,
      action: { label: "Open Week", onClick: () => router.push("/week") },
    });
  }, [offerCopy, toast, router]);

  const { damaged } = useDamagedData();
  const damagedNote = damaged.length > 0 ? " Some saved data is damaged. Undo puts it back exactly as it is now." : "";

  // Small global shortcuts: Ctrl/Cmd+K opens commands, ? shows keys, g then key navigates.
  React.useEffect(() => {
    let gPressedAt = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTypingTarget(event.target)) return;
      // Other open dialogs keep focus and keys; the palette handles its own close.
      if (!paletteOpen && document.querySelector("dialog[open]")) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "k") {
        event.preventDefault();
        setPaletteShortcuts(false);
        setPaletteOpen(true);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (paletteOpen) return;
      if (event.key === "?") {
        event.preventDefault();
        setPaletteShortcuts(true);
        setPaletteOpen(true);
        gPressedAt = 0;
        return;
      }
      const now = Date.now();
      if (key === "g" && !event.shiftKey) {
        gPressedAt = now;
        return;
      }
      if (gPressedAt > 0 && now - gPressedAt <= 1500) {
        gPressedAt = 0;
        const href = navigationShortcutHref(key);
        if (href) {
          event.preventDefault();
          router.push(href);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paletteOpen, router]);

  // Move keyboard focus to the active tab in the bottom bar after navigation.
  React.useEffect(() => {
    if (!navRef.current) return;
    const active = navRef.current.querySelector<HTMLElement>('[aria-current="page"]');
    active?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);

  const openCount = items.filter((item) => item.status === "open").length;
  const settingsActive = pathname === "/settings" || pathname.startsWith("/settings/");
  const bootHeading = pageHeadingForPath(pathname);

  return (
    <div className="min-h-dvh">
      <CardDeepLinkOpener />
      <DueReminderRunner />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-accent-ink"
      >
        Skip to content
      </a>

      {/* Mobile top bar */}
      <header className="safe-top sticky top-0 z-40 border-b border-line/70 bg-canvas/85 backdrop-blur-xl lg:hidden">
        <div className="flex h-15 items-center justify-between px-4 sm:px-6">
          <Link href="/" aria-label="Daystack home" className="rounded-full">
            <Logo className="[&>span]:hidden [&>span]:text-xl min-[384px]:[&>span]:inline sm:[&>span]:text-[1.55rem]" />
          </Link>
          <div className="flex items-center gap-1.5">
            <CommandPalette
              open={paletteOpen}
              showShortcuts={paletteShortcuts}
              onOpen={() => {
                setPaletteShortcuts(false);
                setPaletteOpen(true);
              }}
              onClose={() => setPaletteOpen(false)}
              onShowShortcuts={setPaletteShortcuts}
            />
            <Link
              href="/settings"
              aria-label="Settings"
              aria-current={settingsActive ? "page" : undefined}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface-2 text-muted transition hover:border-line-strong hover:text-ink active:scale-95"
            >
              <SettingsIcon className="h-4 w-4" strokeWidth={1.9} />
            </Link>
            <button
              type="button"
              onClick={handleDemoClick}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 text-xs font-semibold text-ink transition hover:border-line-strong hover:bg-surface-3 active:scale-95"
            >
              <Sparkles className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
              Demo
            </button>
            {!isStandalone ? (
              <button
                type="button"
                onClick={() => void install()}
                aria-label={canInstall ? "Install Daystack app" : "How to install Daystack"}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface-2 text-muted transition hover:border-line-strong hover:text-ink active:scale-95"
              >
                <Download className="h-4 w-4" strokeWidth={1.9} />
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[17.5rem] flex-col overflow-y-auto border-r border-line/80 bg-canvas/70 px-6 py-8 backdrop-blur-xl lg:flex xl:w-[18.5rem] xl:px-7">
        <Link href="/" aria-label="Daystack home" className="w-fit rounded-2xl">
          <Logo />
        </Link>
        <p className="mt-3 max-w-[13rem] text-sm leading-relaxed text-muted">
          Dump everything. <span className="text-ink">Do the next thing.</span>
        </p>

        <nav aria-label="Main navigation" className="mt-10 flex flex-col gap-1.5">
          {NAV_ITEMS.map((item) => {
            const active = item.isActive(pathname);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group flex h-12 items-center gap-3 rounded-2xl px-3.5 text-[15px] font-semibold transition-all",
                  active
                    ? "bg-surface-2 text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                    : "text-muted hover:bg-white/[0.035] hover:text-ink",
                )}
              >
                <Icon
                  className={cn("h-[19px] w-[19px] transition-colors", active ? "text-accent" : "text-faint group-hover:text-muted")}
                  strokeWidth={1.9}
                />
                <span className="flex-1">{item.label}</span>
                {item.href === "/" && active && openCount > 0 ? (
                  <span className="rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-bold text-accent">
                    {openCount}
                  </span>
                ) : null}
                {active ? <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" /> : null}
              </Link>
            );
          })}
        </nav>

        <Link
          href="/settings"
          aria-current={settingsActive ? "page" : undefined}
          className={cn(
            "mt-1.5 flex h-11 items-center gap-3 rounded-2xl px-3.5 text-sm font-semibold transition-all",
            settingsActive
              ? "bg-surface-2 text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
              : "text-muted hover:bg-white/[0.035] hover:text-ink",
          )}
        >
          <SettingsIcon
            className={cn("h-[18px] w-[18px]", settingsActive ? "text-accent" : "text-faint")}
            strokeWidth={1.9}
          />
          Settings
        </Link>

        <Link
          href="/dump"
          className="mt-7 flex items-center justify-between gap-3 rounded-3xl border border-accent/20 bg-accent/[0.07] p-4 transition hover:border-accent/35 hover:bg-accent/[0.1]"
        >
          <div className="min-w-0">
            <p className="text-sm font-bold text-ink">Brain overflowing?</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Dump it in 10 seconds. Daystack sorts it.</p>
          </div>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink shadow-accent">
            <Plus className="h-5 w-5" strokeWidth={2.4} />
          </span>
        </Link>

        <div className="mt-auto space-y-2 pt-8">
          <button
            type="button"
            onClick={() => {
              setPaletteShortcuts(false);
              setPaletteOpen(true);
            }}
            className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-muted transition hover:bg-white/[0.04] hover:text-ink"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.05]">
              <Command className="h-4 w-4" strokeWidth={1.9} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Commands</span>
              <span className="block truncate text-[11px] text-faint">Jump with Ctrl or ⌘ + K</span>
            </span>
          </button>
          <button
            type="button"
            onClick={handleDemoClick}
            disabled={!hydrated}
            className="flex w-full items-center gap-3 rounded-2xl border border-line bg-surface-2/70 px-4 py-3 text-left transition hover:border-line-strong hover:bg-surface-2 disabled:opacity-50"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent/10 text-accent">
              <Sparkles className="h-4 w-4" strokeWidth={1.9} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">{hasData ? "Reload demo mode" : "Load demo mode"}</span>
              <span className="block truncate text-[11px] text-faint">See a full stack in one click</span>
            </span>
          </button>

          {!isStandalone ? (
            <button
              type="button"
              onClick={() => void install()}
              className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-muted transition hover:bg-white/[0.04] hover:text-ink"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.05]">
                <Download className="h-4 w-4" strokeWidth={1.9} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">Install app</span>
                <span className="block truncate text-[11px] text-faint">Desktop, iPhone, and Android</span>
              </span>
            </button>
          ) : null}

          <BackupControls variant="compact" />

          <div className="flex items-center justify-between gap-2 px-4 pt-2 text-[11px] text-faint">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.9} />
              Saved on this device
            </span>
            {hasData ? (
              <button
                type="button"
                onClick={openClearDialog}
                className="rounded-full px-2 py-1 font-semibold text-faint transition hover:bg-white/[0.05] hover:text-muted"
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>
      </aside>

      <main
        id="main-content"
        tabIndex={-1}
        className="min-h-dvh pb-safe-nav focus:outline-none lg:pl-[17.5rem] xl:pl-[18.5rem]"
      >
        <div className="mx-auto w-full max-w-[74rem] px-4 pt-6 sm:px-6 lg:px-10 lg:pt-11">
          {hydrated ? <KeptUndoSkipNotice announce={!settingsActive} /> : null}
          {hydrated && !settingsActive ? <KeptUndoRecoveryNotice /> : null}
          {hydrated && !settingsActive ? <KeptUndoPendingNotice /> : null}
          {hydrated ? <KeptUndoNotices /> : null}
          {hydrated ? (
            children
          ) : (
            <BootScreen heading={bootHeading} />
          )}
          {hydrated && settingsActive ? (
            <div className="mt-8 lg:hidden">
              <button
                type="button"
                onClick={openClearDialog}
                className="min-h-11 rounded-xl border border-line px-4 text-sm font-semibold text-danger hover:border-line-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Reset All
              </button>
            </div>
          ) : null}
        </div>
      </main>

      {/* Mobile bottom navigation */}
      <nav
        ref={navRef}
        aria-label="Main navigation"
        className="pb-safe-bar fixed inset-x-0 bottom-0 z-40 border-t border-line/80 bg-surface/92 backdrop-blur-xl lg:hidden"
      >
        <ul className="mx-auto grid h-[4.25rem] max-w-lg grid-cols-6 px-2">
          {NAV_ITEMS.map((item) => {
            const active = item.isActive(pathname);
            const Icon = item.icon;
            const isDump = item.href === "/dump";
            return (
              <li key={item.href} className="flex">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 w-full flex-col items-center justify-center gap-1 rounded-2xl text-[10.5px] font-semibold transition-colors",
                    active ? "text-ink" : "text-faint hover:text-muted",
                  )}
                >
                  {isDump ? (
                    <span
                      className={cn(
                        "-mt-4 flex h-11 w-11 items-center justify-center rounded-full border-4 border-surface transition-all",
                        active
                          ? "bg-accent text-accent-ink shadow-accent"
                          : "bg-surface-3 text-accent hover:bg-line-strong",
                      )}
                    >
                      <Icon className="h-5 w-5" strokeWidth={2.1} />
                    </span>
                  ) : (
                    <span className="relative flex h-6 w-6 items-center justify-center">
                      <Icon
                        className={cn("h-[21px] w-[21px] transition-colors", active && "text-accent")}
                        strokeWidth={active ? 2.2 : 1.8}
                      />
                    </span>
                  )}
                  <span className={cn(isDump && "mt-0.5", active && "text-accent")}>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <ConfirmDialog
        open={demoDialogOpen}
        onClose={() => {
          if (!replaceSafetyDialogOpen) closeDialog();
        }}
        title="Load demo mode?"
        description={`This replaces the cards on this device with the Daystack demo stack. A safety copy of your current cards and sections is kept for 24 hours so you can undo this.${damagedNote}`}
        cancelLabel="Keep my data"
        confirmLabel="Load demo"
        confirmVariant="primary"
        confirmIcon={<Sparkles className="h-4 w-4" strokeWidth={2} aria-hidden="true" />}
        onConfirm={loadDemoNow}
      />

      <ConfirmDialog
        open={clearDialogOpen}
        onClose={() => {
          if (!replaceSafetyDialogOpen) closeDialog();
        }}
        title="Clear all local data?"
        description={`This removes every card and checklist item saved in this browser. A safety copy of your cards and sections is kept for 24 hours so you can undo this. The daily copy is deleted too.${damagedNote}`}
        confirmLabel="Clear everything"
        onConfirm={confirmClear}
      />

      <SafetyReplaceDialog
        open={replaceSafetyDialogOpen}
        kind={replaceSafetyAction === "demo" ? "demo" : "reset"}
        savedAt={safetyUndo?.savedAt ?? null}
        onClose={closeDialog}
        onConfirm={confirmReplaceSafety}
      />
    </div>
  );
}

function BootScreen({ heading }: { heading: string | null }) {
  return (
    <div aria-busy="true" aria-label="Loading Daystack" className="animate-fade">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 animate-soft-pulse items-center justify-center rounded-2xl border border-line bg-surface-2">
          <LogoMark className="h-8 w-8" />
        </span>
        <div className="min-w-0">
          {heading ? (
            <h1 className="break-words font-display text-3xl font-semibold text-ink">{heading}</h1>
          ) : (
            <p className="font-display text-3xl font-semibold text-ink">Daystack</p>
          )}
          <p className="mt-1 text-sm text-muted">Opening your stack…</p>
        </div>
      </div>
      <div className="mt-8 space-y-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="rounded-3xl border border-line bg-surface/70 p-5">
            <div className="flex items-center gap-3">
              <div className="shimmer h-10 w-10 rounded-2xl" />
              <div className="flex-1 space-y-2">
                <div className="shimmer h-3 w-24 rounded-full" />
                <div className="shimmer h-5 w-2/3 rounded-full" />
              </div>
            </div>
            <div className="shimmer mt-5 h-3 w-1/2 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
