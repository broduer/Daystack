"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  CalendarClock,
  Check,
  ImagePlus,
  Info,
  Loader2,
  LockKeyhole,
  Mic,
  ReceiptText,
  Sparkles,
  Square,
  Wallet,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { DraftCard } from "@/components/draft-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";
import { useApp } from "@/components/app-provider";
import { useNow } from "@/components/hooks";
import { useSpeechToText } from "@/components/use-speech";
import { DUMP_EXAMPLES, GROCERY_RECEIPT_TEXT, parseDump } from "@/lib/parser";
import {
  blobToDataUrl,
  getClipboardImageFile,
  prepareImageAttachment,
  sharedTextFromSearch,
  takeSharedPayload,
} from "@/lib/share";
import type { ItemDraft, ItemSource, ParseOutcome } from "@/lib/types";
import { cn, uid } from "@/lib/utils";

const MAX_TEXT_CHARS = 8000;

type Phase = "idle" | "parsing" | "review";

interface DraftEntry {
  key: string;
  draft: ItemDraft;
}

interface AttachedImage {
  dataUrl: string;
  name: string;
}

const EXAMPLE_ICONS: Record<string, React.ReactNode> = {
  receipt: <ReceiptText className="h-4 w-4" strokeWidth={1.9} />,
  bill: <Wallet className="h-4 w-4" strokeWidth={1.9} />,
  errand: <Sparkles className="h-4 w-4" strokeWidth={1.9} />,
  renewal: <CalendarClock className="h-4 w-4" strokeWidth={1.9} />,
};

export function DumpView() {
  const router = useRouter();
  const { addItems } = useApp();
  const { toast } = useToast();
  const now = useNow();

  const [text, setText] = React.useState("");
  const [image, setImage] = React.useState<AttachedImage | null>(null);
  const [voiceUsed, setVoiceUsed] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [outcome, setOutcome] = React.useState<ParseOutcome | null>(null);
  const [drafts, setDrafts] = React.useState<DraftEntry[]>([]);
  const [interim, setInterim] = React.useState("");
  const [dragOver, setDragOver] = React.useState(false);

  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const previewRef = React.useRef<HTMLDivElement>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const voiceBaseRef = React.useRef("");
  const exampleRunRef = React.useRef(0);
  const sharedHandledRef = React.useRef(false);

  const inputRef = React.useRef({ text, image });
  inputRef.current = { text, image };

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleVoiceTranscript = React.useCallback((finalText: string, interimText: string) => {
    const base = voiceBaseRef.current;
    const joined = [base, finalText, interimText].filter((part) => part && part.trim().length > 0).join(" ");
    setText(joined);
    setInterim(interimText);
  }, []);

  const handleVoiceError = React.useCallback(
    (message: string) => {
      setInterim("");
      toast({ title: "Voice input", description: message, tone: "danger" });
    },
    [toast],
  );

  const handleVoiceEnd = React.useCallback(() => {
    setInterim("");
  }, []);

  const speech = useSpeechToText({
    onTranscript: handleVoiceTranscript,
    onError: handleVoiceError,
    onEnd: handleVoiceEnd,
  });

  const sourceFor = React.useCallback(
    (hasImage: boolean, usedVoice: boolean): ItemSource => (hasImage ? "photo" : usedVoice ? "voice" : "text"),
    [],
  );

  const clearReview = React.useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase("idle");
    setOutcome(null);
    setDrafts([]);
    setInterim("");
  }, []);

  const handleTextChange = (value: string) => {
    setText(value);
    if (phase !== "idle") clearReview();
  };

  const toggleVoice = () => {
    if (speech.listening) {
      speech.stop();
      return;
    }
    if (!speech.supported) return;
    voiceBaseRef.current = text.trim();
    setInterim("");
    clearReview();
    setVoiceUsed(true);
    speech.start();
  };

  const loadSampleReceipt = async (): Promise<string | null> => {
    try {
      const response = await fetch("/demo-receipt.png");
      if (!response.ok) return null;
      const blob = await response.blob();
      return await blobToDataUrl(blob);
    } catch {
      return null;
    }
  };

  const runParse = React.useCallback(
    async (override?: { text: string; image: AttachedImage | null; source?: ItemSource }) => {
      const rawText = (override?.text ?? inputRef.current.text).trim();
      const rawImage = override?.image === undefined ? inputRef.current.image : override.image;
      if (!rawText && !rawImage) {
        toast({ title: "Nothing to read yet", description: "Type a note, add a photo, or tap an example.", tone: "danger" });
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setPhase("parsing");
      setOutcome(null);
      setDrafts([]);

      try {
        const result = await parseDump(
          { text: rawText, imageDataUrl: rawImage?.dataUrl ?? null },
          { signal: controller.signal, now: new Date() },
        );
        if (controller.signal.aborted) return;
        setOutcome(result);
        setDrafts(result.items.map((draft) => ({ key: uid(), draft })));
        setPhase("review");
        if (typeof window !== "undefined" && window.matchMedia("(max-width: 1279px)").matches) {
          window.setTimeout(() => {
            previewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 90);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setPhase("idle");
        toast({
          title: "The dump could not be read",
          description: error instanceof Error ? error.message : "Try again in a moment.",
          tone: "danger",
        });
      }
    },
    [toast],
  );

  const handleFile = React.useCallback(
    async (file: File | undefined | null, options?: { autoParse?: boolean }) => {
      if (!file) return;
      const prepared = await prepareImageAttachment(file);
      if (!prepared.ok) {
        toast({ title: prepared.title, description: prepared.description, tone: "danger" });
        return;
      }
      clearReview();
      setImage(prepared.image);
      if (options?.autoParse) {
        void runParse({ text: inputRef.current.text, image: prepared.image });
      }
    },
    [clearReview, runParse, toast],
  );

  const onFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    void handleFile(file);
  };

  const removeImage = () => {
    setImage(null);
    if (phase !== "idle") clearReview();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (speech.listening) speech.stop();
    void runParse();
  };

  const handleExample = async (example: (typeof DUMP_EXAMPLES)[number]) => {
    if (phase === "parsing") return;
    if (speech.listening) speech.stop();
    exampleRunRef.current += 1;
    const runId = exampleRunRef.current;
    setVoiceUsed(false);
    setInterim("");
    let sampleImage: AttachedImage | null = null;
    if (example.kind === "receipt") {
      const dataUrl = await loadSampleReceipt();
      if (runId !== exampleRunRef.current) return;
      if (dataUrl) sampleImage = { dataUrl, name: "Fresh Mart receipt.png" };
    }
    const exampleText = example.text || GROCERY_RECEIPT_TEXT;
    setText(exampleText);
    setImage(sampleImage);
    void runParse({ text: exampleText, image: sampleImage });
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLFormElement>) => {
    const file = getClipboardImageFile(event.clipboardData);
    if (!file) return;
    event.preventDefault();
    void handleFile(file, { autoParse: true });
  };

  // Shared notes and photos land in review automatically. The service worker saves photo shares
  // in Cache Storage; text shares also work from plain /dump?shareText=... links.
  React.useEffect(() => {
    if (sharedHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const shareError = params.get("shareError");
    const directText = sharedTextFromSearch(params);
    const shared = params.get("shared");
    if (!shareError && !directText && !shared) return;
    sharedHandledRef.current = true;
    void (async () => {
      try {
        if (shareError === "photo") {
          toast({
            title: "Photo share needs the installed app",
            description: directText
              ? "The note was still sent to review. Install Daystack for offline photo sharing, or paste the photo."
              : "Install Daystack for offline photo sharing, or paste the screenshot into Dump.",
            tone: "danger",
          });
          if (directText) {
            const clipped = directText.slice(0, MAX_TEXT_CHARS);
            setText(clipped);
            void runParse({ text: clipped, image: null });
          }
        } else if (shareError === "read") {
          toast({
            title: "Could not read that share",
            description: "Paste the note or photo into Dump instead.",
            tone: "danger",
          });
        } else if (directText) {
          const clipped = directText.slice(0, MAX_TEXT_CHARS);
          setText(clipped);
          void runParse({ text: clipped, image: null });
        } else if (shared) {
          const payload = await takeSharedPayload();
          if (payload) {
            const clipped = payload.text.slice(0, MAX_TEXT_CHARS);
            if (clipped) setText(clipped);
            if (payload.image) setImage(payload.image);
            if (payload.error) {
              toast({ title: "Shared image could not be read", description: payload.error, tone: "danger" });
            }
            if (clipped || payload.image) {
              void runParse({ text: clipped, image: payload.image ?? null });
            } else if (!payload.error) {
              toast({ title: "Nothing to share", description: "Share a note or a photo first.", tone: "default" });
            }
          } else {
            toast({
              title: "Shared item was not found",
              description: "The share was not saved. Paste the note or photo into Dump instead.",
              tone: "danger",
            });
          }
        }
      } catch {
        toast({ title: "Could not read the shared item", description: "Paste it into Dump instead.", tone: "danger" });
      } finally {
        if (window.location.pathname.startsWith("/dump")) {
          window.history.replaceState(null, "", "/dump");
        }
      }
    })();
  }, [runParse, toast]);

  const updateDraft = (key: string, next: ItemDraft) => {
    setDrafts((previous) => previous.map((entry) => (entry.key === key ? { ...entry, draft: next } : entry)));
  };

  const removeDraft = (key: string) => {
    setDrafts((previous) => previous.filter((entry) => entry.key !== key));
  };

  const handleSave = () => {
    if (drafts.length === 0) return;
    const invalid = drafts.some((entry) => entry.draft.title.trim().length === 0);
    if (invalid) {
      toast({ title: "Every card needs a title", description: "Add a short title or remove the empty card.", tone: "danger" });
      return;
    }
    const source = sourceFor(Boolean(image), voiceUsed);
    const created = addItems(
      drafts.map((entry) => entry.draft),
      source,
    );
    if (created.length === 0) {
      toast({ title: "Nothing was saved", description: "Try reading the dump again.", tone: "danger" });
      return;
    }
    toast({
      title: `Saved ${created.length} ${created.length === 1 ? "card" : "cards"} to your stack`,
      description: "Today is re-sorted. Future bills and pantry items wait in Vault and Pantry.",
      tone: "success",
    });
    setText("");
    setImage(null);
    setVoiceUsed(false);
    setInterim("");
    setOutcome(null);
    setDrafts([]);
    setPhase("idle");
    router.push("/");
  };

  const backToEdit = () => {
    setPhase("idle");
    setOutcome(null);
    setDrafts([]);
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const startOver = () => {
    clearReview();
    setText("");
    setImage(null);
    setVoiceUsed(false);
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  };

  const hasInput = text.trim().length > 0 || Boolean(image);
  const isParsing = phase === "parsing";
  const remainingChars = MAX_TEXT_CHARS - text.length;

  return (
    <div className="animate-fade">
      <PageHeader
        eyebrow="Brain dump"
        title={
          <>
            Get it out of your head<span className="text-accent">.</span>
          </>
        }
        description="Type it, paste it, snap it, or say it. Messy is fine. Daystack turns the pile into cards and shows you the parse before anything is saved."
      />

      <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] xl:items-start xl:gap-7">
        <div className="min-w-0 space-y-5">
          <form
            onSubmit={handleSubmit}
            onPaste={handlePaste}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              setDragOver(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(false);
              const file = event.dataTransfer.files?.[0];
              void handleFile(file);
            }}
            className={cn(
              "rounded-[2rem] border bg-surface/85 p-4 shadow-card transition-colors sm:p-5",
              dragOver ? "border-accent/60 bg-accent/[0.04]" : "border-line",
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="dump-text" className="text-sm font-bold text-ink">
                What’s on your mind?
              </label>
              <span className="hidden text-[11px] text-faint sm:inline">Text · Photo · Voice</span>
            </div>

            <textarea
              id="dump-text"
              ref={textareaRef}
              value={text}
              onChange={(event) => handleTextChange(event.target.value.slice(0, MAX_TEXT_CHARS))}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  if (hasInput && !isParsing) void runParse();
                }
              }}
              rows={7}
              placeholder={"Electric bill $142 due Friday\nMilk expires tomorrow\nBuy furnace filter at Home Depot…"}
              className="mt-3 min-h-[11.5rem] w-full resize-y rounded-2xl border border-line bg-canvas/70 px-4 py-3.5 text-base leading-relaxed text-ink placeholder:text-faint/80 outline-none transition-colors focus:border-accent/50 focus:ring-2 focus:ring-accent/15 sm:min-h-[13rem]"
            />

            {speech.listening ? (
              <div className="mt-3 flex items-center gap-3 rounded-2xl border border-accent/25 bg-accent/[0.07] px-3.5 py-3">
                <span className="flex h-5 items-end gap-[3px]" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((bar) => (
                    <span
                      key={bar}
                      className="w-[3px] origin-bottom animate-bar rounded-full bg-accent"
                      style={{ height: "100%", animationDelay: `${bar * 110}ms` }}
                    />
                  ))}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-accent">Listening…</p>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {interim || "Say what you need to remember. Tap Stop when you are done."}
                  </p>
                </div>
              </div>
            ) : null}

            {image ? (
              <div className="mt-3 flex items-center gap-3 rounded-2xl border border-line bg-canvas/60 p-2.5 pr-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.dataUrl}
                  alt={`Preview of ${image.name}`}
                  className="h-16 w-16 shrink-0 rounded-xl border border-line object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-faint">Photo attached</p>
                  <p className="mt-0.5 truncate text-sm font-semibold text-ink">{image.name}</p>
                  <p className="mt-0.5 text-[11px] text-faint">Ready to read</p>
                </div>
                <button
                  type="button"
                  onClick={removeImage}
                  aria-label="Remove attached photo"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-danger/10 hover:text-danger"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            ) : null}

            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={onFileInputChange}
                tabIndex={-1}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="h-10 px-3.5 text-xs"
                disabled={isParsing}
              >
                <ImagePlus className="h-4 w-4" strokeWidth={1.9} />
                {image ? "Replace photo" : "Add photo"}
              </Button>
              <Button
                type="button"
                variant={speech.listening ? "danger" : "secondary"}
                size="sm"
                onClick={toggleVoice}
                disabled={!speech.supported || isParsing}
                className="h-10 px-3.5 text-xs"
                aria-pressed={speech.listening}
              >
                {speech.listening ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" strokeWidth={2} />
                    Stop voice
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" strokeWidth={1.9} />
                    Voice note
                  </>
                )}
              </Button>
              {!speech.supported ? (
                <span className="text-[11px] leading-snug text-faint">
                  Voice input is not available in this browser. Type your note instead.
                </span>
              ) : (
                <span className="ml-auto hidden text-[11px] text-faint sm:inline">⌘/Ctrl + Enter to read</span>
              )}
            </div>

            {!speech.supported ? null : (
              <p className="mt-2 text-[11px] leading-relaxed text-faint sm:hidden">
                Voice uses your browser’s speech service. Tap Stop when you are done.
              </p>
            )}

            <p className="mt-2 text-[11px] leading-relaxed text-faint">
              Paste a screenshot or receipt photo with Ctrl/Cmd + V to send it straight to review.
            </p>

            {remainingChars < 1200 ? (
              <p className="mt-2 text-right text-[11px] text-faint">{remainingChars} characters left</p>
            ) : null}

            <div className="mt-4 border-t border-line/70 pt-4">
              <Button type="submit" variant="primary" size="lg" disabled={!hasInput || isParsing} className="w-full">
                {isParsing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.2} />
                    Reading your dump…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" strokeWidth={2} />
                    Read my dump
                  </>
                )}
              </Button>
              <p className="mt-2.5 text-center text-[11px] leading-relaxed text-faint">
                You will see every card before it saves. Nothing is added automatically.
              </p>
            </div>
          </form>

          <section aria-labelledby="dump-examples-title">
            <div className="mb-3 flex items-end justify-between gap-3">
              <div>
                <h2 id="dump-examples-title" className="font-display text-xl font-semibold text-ink">
                  Or try an example
                </h2>
                <p className="mt-0.5 text-xs text-faint">Tap one and the parse appears instantly.</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {DUMP_EXAMPLES.map((example) => (
                <button
                  key={example.id}
                  type="button"
                  onClick={() => void handleExample(example)}
                  disabled={isParsing}
                  className="group flex min-h-[5.25rem] flex-col items-start justify-between rounded-2xl border border-line bg-surface/75 p-3.5 text-left transition hover:border-accent/30 hover:bg-surface-2 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 sm:p-4"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.05] text-accent transition group-hover:bg-accent/12">
                      {EXAMPLE_ICONS[example.id]}
                    </span>
                    <ArrowUpRight
                      className="h-4 w-4 text-faint transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent"
                      strokeWidth={1.9}
                    />
                  </div>
                  <div className="mt-3 min-w-0">
                    <p className="text-[13px] font-bold leading-tight text-ink">{example.label}</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-faint">{example.hint}</p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>

        <div ref={previewRef} className="min-w-0 scroll-mt-24">
          {phase === "parsing" ? <ParsingPanel /> : null}
          {phase === "review" && outcome ? (
            <PreviewPanel
              outcome={outcome}
              drafts={drafts}
              now={now}
              onUpdate={updateDraft}
              onRemove={removeDraft}
              onSave={handleSave}
              onBack={backToEdit}
              onStartOver={startOver}
            />
          ) : null}
          {phase === "idle" ? <TipsPanel /> : null}
        </div>
      </div>
    </div>
  );
}

function ParsingPanel() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="animate-fade rounded-[2rem] border border-line bg-surface/85 p-5 shadow-card sm:p-6"
    >
      <div className="flex items-center gap-3">
        <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-accent/12 text-accent">
          <Sparkles className="h-4 w-4 animate-soft-pulse" strokeWidth={2} />
        </span>
        <div>
          <p className="text-sm font-bold text-ink">Reading your dump…</p>
          <p className="mt-0.5 text-xs text-muted">Finding dates, amounts, and the next small step.</p>
        </div>
      </div>
      <div className="mt-5 space-y-3">
        {[0, 1].map((entry) => (
          <div key={entry} className="rounded-3xl border border-line bg-canvas/40 p-4">
            <div className="flex items-center gap-3">
              <div className="shimmer h-10 w-10 rounded-2xl" />
              <div className="flex-1 space-y-2">
                <div className="shimmer h-2.5 w-16 rounded-full" />
                <div className="shimmer h-4 w-3/5 rounded-full" />
              </div>
            </div>
            <div className="shimmer mt-4 h-3 w-4/5 rounded-full" />
            <div className="mt-2 flex gap-2">
              <div className="shimmer h-5 w-16 rounded-full" />
              <div className="shimmer h-5 w-14 rounded-full" />
              <div className="shimmer h-5 w-20 rounded-full" />
            </div>
          </div>
        ))}
      </div>
      <p className="mt-4 text-[11px] leading-relaxed text-faint">
        This usually takes a second. The first AI request on a cold server can take a little longer.
      </p>
    </div>
  );
}

function PreviewPanel({
  outcome,
  drafts,
  now,
  onUpdate,
  onRemove,
  onSave,
  onBack,
  onStartOver,
}: {
  outcome: ParseOutcome;
  drafts: DraftEntry[];
  now: Date;
  onUpdate: (key: string, next: ItemDraft) => void;
  onRemove: (key: string) => void;
  onSave: () => void;
  onBack: () => void;
  onStartOver: () => void;
}) {
  const count = drafts.length;
  return (
    <section
      aria-labelledby="parse-preview-title"
      className="animate-rise rounded-[2rem] border border-line-strong bg-surface/70 p-4 shadow-card sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={outcome.engine === "ai" ? "accent" : "neutral"} size="sm">
          {outcome.engine === "ai" ? (
            <>
              <Sparkles className="h-3 w-3" strokeWidth={2.2} />
              AI parse
            </>
          ) : (
            "Built-in parser"
          )}
        </Badge>
        <span className="text-[11px] font-semibold text-faint">Review before saving</span>
      </div>
      <h2 id="parse-preview-title" className="mt-2.5 font-display text-[1.85rem] font-semibold leading-tight tracking-[-0.02em] text-ink">
        {count === 0 ? "Nothing to save yet." : count === 1 ? "One card, ready to check." : `${count} cards, ready to check.`}
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">
        {count === 0
          ? "I could not find a clear task in that dump."
          : "Edit anything that looks off. Save when it feels right."}
      </p>

      {outcome.notice ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-warn/20 bg-warn/[0.06] px-3.5 py-3 text-xs leading-relaxed text-warn/90">
          <Info className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.9} />
          <span>{outcome.notice}</span>
        </div>
      ) : null}

      {count === 0 ? (
        <div className="mt-5 rounded-2xl border border-dashed border-line-strong bg-canvas/40 p-5 text-center">
          <p className="text-sm font-semibold text-ink">Try a little more detail.</p>
          <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-muted">
            For example: “Electric bill $142 due Friday” or “Milk expires tomorrow”. You can also add a clearer photo.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button variant="primary" size="sm" onClick={onBack} className="h-10 px-4">
              Back to edit
            </Button>
            <Button variant="ghost" size="sm" onClick={onStartOver} className="h-10 px-3">
              Start over
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-5 space-y-3">
            {drafts.map((entry, index) => (
              <DraftCard
                key={entry.key}
                draft={entry.draft}
                index={index}
                total={count}
                now={now}
                onChange={(next) => onUpdate(entry.key, next)}
                onRemove={() => onRemove(entry.key)}
              />
            ))}
          </div>

          {count > 0 ? (
            <div className="mt-4 rounded-2xl border border-line bg-surface-2/80 p-3.5">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <Button variant="primary" size="md" onClick={onSave} className="w-full sm:flex-1">
                  <Check className="h-4 w-4" strokeWidth={2.4} />
                  Save {count === 1 ? "card" : `${count} cards`} to my stack
                </Button>
                <Button variant="secondary" size="md" onClick={onBack} className="w-full sm:w-auto">
                  Back to edit
                </Button>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2 px-1">
                <p className="text-[11px] leading-relaxed text-faint">
                  {count > 0 ? "Food lands in Pantry. Bills and renewals land in Vault." : ""}
                </p>
                <button
                  type="button"
                  onClick={onStartOver}
                  className="shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold text-faint transition hover:bg-white/[0.05] hover:text-muted"
                >
                  Start over
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function TipsPanel() {
  const tips = [
    {
      icon: <ReceiptText className="h-4 w-4" strokeWidth={1.9} />,
      title: "Drop the whole receipt",
      text: "Each line becomes its own pantry card with price and expiry when it is there.",
    },
    {
      icon: <CalendarClock className="h-4 w-4" strokeWidth={1.9} />,
      title: "Say dates like you think them",
      text: "“Tomorrow”, “Friday”, “next Tuesday”, and “in 3 days” all resolve to real dates.",
    },
    {
      icon: <Wallet className="h-4 w-4" strokeWidth={1.9} />,
      title: "Add money when it matters",
      text: "Bills and renewals with an amount show up in Vault with a monthly total.",
    },
  ];
  return (
    <aside className="rounded-[2rem] border border-line bg-surface/60 p-5 sm:p-6">
      <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-faint">A good dump is messy</p>
      <h2 className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink">
        You do not need to format it.
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Write it the way you would text a friend. Daystack pulls out the useful parts and lets you fix anything
        before it sticks.
      </p>
      <ul className="mt-5 space-y-2.5">
        {tips.map((tip) => (
          <li key={tip.title} className="flex gap-3 rounded-2xl border border-line/80 bg-canvas/40 p-3.5">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-accent">
              {tip.icon}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">{tip.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{tip.text}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-line/70 px-3.5 py-3 text-[11px] leading-relaxed text-faint">
        <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
        <span>
          Your stack stays in this browser. Photos are sent to the parser only when you tap Read my dump, and never
          leave this device in offline mode.
        </span>
      </div>
    </aside>
  );
}
