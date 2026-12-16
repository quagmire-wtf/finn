"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Brain,
  ChevronDown,
  Paperclip,
  SendHorizontal,
  Square,
  X,
} from "lucide-react";
import type { ModelTypeaheadOption } from "@/components/ModelTypeahead";
import { readStorage, writeStorage } from "@/lib/brand";
import {
  REASONING_EFFORTS,
  type AskAttachmentUpload,
  type ReasoningEffort,
} from "@/lib/ask-types";
import { cn } from "@/lib/utils";
import { LightboxableImage } from "./AskImageLightbox";

export type AskComposerModelCaps = {
  vision?: boolean;
  pdf?: boolean;
  maxImages?: number;
};

const PROVIDERS = [
  { value: "lmstudio" as const, label: "LM Studio" },
  { value: "openrouter" as const, label: "OpenRouter" },
  { value: "custom" as const, label: "Custom" },
];

const COMPOSER_HEIGHT_KEY = "askComposerHeight";
const COMPOSER_HEIGHT_MIN = 44;
const COMPOSER_HEIGHT_MAX = 480;
const COMPOSER_HEIGHT_DEFAULT = 88;

function clampComposerHeight(n: number) {
  return Math.min(
    COMPOSER_HEIGHT_MAX,
    Math.max(COMPOSER_HEIGHT_MIN, Math.round(n)),
  );
}

function readComposerHeight() {
  if (typeof window === "undefined") return COMPOSER_HEIGHT_DEFAULT;
  const raw = Number(readStorage(window.localStorage, COMPOSER_HEIGHT_KEY));
  return Number.isFinite(raw) ? clampComposerHeight(raw) : COMPOSER_HEIGHT_DEFAULT;
}

export function AskComposer({
  disabled,
  isRunning,
  onSend,
  onStop,
  provider,
  onProviderChange,
  model,
  onModelChange,
  models,
  reasoning,
  onReasoningChange,
  className,
  modelCaps,
}: {
  disabled?: boolean;
  isRunning: boolean;
  onSend: (opts: {
    text: string;
    attachments: AskAttachmentUpload[];
  }) => void | Promise<void>;
  onStop: () => void;
  provider: "lmstudio" | "openrouter" | "custom";
  onProviderChange: (p: "lmstudio" | "openrouter" | "custom") => void;
  model: string;
  onModelChange: (id: string) => void;
  models: ModelTypeaheadOption[];
  reasoning: ReasoningEffort;
  onReasoningChange: (r: ReasoningEffort) => void;
  className?: string;
  modelCaps?: AskComposerModelCaps;
}) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<AskAttachmentUpload[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [taHeight, setTaHeight] = useState(COMPOSER_HEIGHT_DEFAULT);
  const [resizing, setResizing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const modelListId = useId();
  const heightRef = useRef(taHeight);
  heightRef.current = taHeight;

  const vision = modelCaps?.vision !== false;
  const pdfOk = !!modelCaps?.pdf;
  const maxImages = modelCaps?.maxImages ?? 4;

  const modelLabel = useMemo(() => {
    const m = models.find((x) => x.id === model);
    return m?.label || model || "Select model";
  }, [models, model]);

  const providerLabel =
    PROVIDERS.find((p) => p.value === provider)?.label || provider;

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return models;
    const tokens = q.split(/\s+/).filter(Boolean);
    return models.filter((m) => {
      const hay = `${m.id} ${m.label}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [models, modelQuery]);

  const loaded = filteredModels.filter((m) => m.loaded !== false);
  const notLoaded = filteredModels.filter((m) => m.loaded === false);
  const cloud = provider === "openrouter";

  useEffect(() => {
    setTaHeight(readComposerHeight());
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      taRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const persistHeight = useCallback((h: number) => {
    const next = clampComposerHeight(h);
    setTaHeight(next);
    if (typeof window !== "undefined") {
      writeStorage(window.localStorage, COMPOSER_HEIGHT_KEY, String(next));
    }
  }, []);

  const onResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      const startY = e.clientY;
      const startH = heightRef.current;
      setResizing(true);
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);

      const onMove = (ev: PointerEvent) => {
        // Drag up → taller
        persistHeight(startH + (startY - ev.clientY));
      };
      const onUp = (ev: PointerEvent) => {
        setResizing(false);
        try {
          target.releasePointerCapture(ev.pointerId);
        } catch {
          /* ignore */
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [persistHeight],
  );

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!shellRef.current?.contains(e.target as Node)) {
        setProviderOpen(false);
        setModelOpen(false);
        setReasonOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = [...files];
      const next: AskAttachmentUpload[] = [];
      let imageCount = attachments.filter((a) => a.kind === "image").length;

      for (const file of list) {
        const mime = file.type || "application/octet-stream";
        const name = file.name || "file";
        const isImage = mime.startsWith("image/");
        const isPdf = mime === "application/pdf" || name.toLowerCase().endsWith(".pdf");
        const isText =
          mime.startsWith("text/") ||
          mime === "application/json" ||
          /\.(txt|md|csv|json|log)$/i.test(name);

        if (isImage) {
          if (modelCaps?.vision === false) continue;
          if (imageCount >= maxImages) continue;
          imageCount += 1;
        } else if (isPdf && !pdfOk && modelCaps?.pdf === false) {
          /* allow as chip */
        }

        const dataUrl = await readAsDataUrl(file);
        const kind = isImage ? "image" : isPdf ? "pdf" : isText ? "text" : "file";
        next.push({
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          mime,
          size: file.size,
          kind,
          dataUrl,
        });
      }
      if (next.length) setAttachments((prev) => [...prev, ...next]);
    },
    [attachments, maxImages, modelCaps, pdfOk],
  );

  useEffect(() => {
    if (modelCaps?.vision === false) {
      setAttachments((prev) => prev.filter((a) => a.kind !== "image"));
    }
  }, [modelCaps?.vision]);

  const submit = async () => {
    const t = text.trim();
    if ((!t && !attachments.length) || isRunning || disabled) return;
    const payload = attachments;
    setText("");
    setAttachments([]);
    await onSend({ text: t, attachments: payload });
  };

  const canSend = !disabled && !isRunning && (!!text.trim() || attachments.length > 0);
  const locked = isRunning || disabled;

  return (
    <div
      className={cn(
        "sticky bottom-0 z-20 shrink-0 border-t border-border/60 bg-background px-4 pt-3 pb-4",
        className,
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) void addFiles(e.dataTransfer.files);
      }}
    >
      <div className="mx-auto w-full max-w-none" ref={shellRef}>
        {/* Unified rounded input shell */}
        <div
          className={cn(
            "relative flex flex-col rounded-[1.35rem] border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-12px_rgba(0,0,0,0.12)] transition-[border-color,box-shadow,ring] duration-200",
            dragOver
              ? "border-primary ring-2 ring-primary/25"
              : "border-border/80 focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/20",
            locked && "opacity-90",
            resizing && "select-none",
          )}
        >
          <button
            type="button"
            aria-label="Resize input"
            title="Drag to resize"
            onPointerDown={onResizePointerDown}
            className={cn(
              "flex h-3 w-full cursor-ns-resize items-center justify-center rounded-t-[1.35rem]",
              "text-muted-foreground/50 hover:text-muted-foreground",
              resizing && "text-foreground/70",
            )}
          >
            <span className="block h-1 w-8 rounded-full bg-current opacity-70" />
          </button>

          {attachments.length ? (
            <div className="flex flex-wrap gap-2 px-3.5 pb-1">
              {attachments.map((a) => (
                <div
                  key={a.id}
                  className="group relative flex items-center gap-2 rounded-xl border border-border/70 bg-muted/40 px-2 py-1 text-xs"
                >
                  {a.kind === "image" && a.dataUrl ? (
                    <LightboxableImage
                      src={a.dataUrl}
                      alt={a.name || "Attachment"}
                      className="size-7 rounded-md object-cover"
                    />
                  ) : null}
                  <span className="max-w-[120px] truncate">{a.name}</span>
                  <button
                    type="button"
                    className="cursor-pointer rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((x) => x.id !== a.id))
                    }
                    aria-label={`Remove ${a.name}`}
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          <textarea
            ref={taRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              isRunning ? "Response running…" : "Ask Finn about your ledger…"
            }
            disabled={locked}
            rows={1}
            style={{ height: taHeight }}
            className={cn(
              "w-full resize-none overflow-y-auto bg-transparent px-4 pt-1 pb-2 text-[0.9375rem] leading-relaxed outline-none placeholder:text-muted-foreground/70",
              "disabled:cursor-not-allowed",
            )}
            onPaste={(e) => {
              const items = e.clipboardData?.items;
              if (!items) return;
              const files: File[] = [];
              for (const item of items) {
                if (item.kind === "file") {
                  const f = item.getAsFile();
                  if (f) files.push(f);
                }
              }
              if (files.length) {
                e.preventDefault();
                void addFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />

          <div className="flex items-center justify-between gap-1.5 px-2 pb-2.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                multiple
                accept={
                  vision
                    ? "image/*,.pdf,.txt,.md,.csv,.json,.log,application/pdf,text/*"
                    : ".pdf,.txt,.md,.csv,.json,.log,application/pdf,text/*"
                }
                onChange={(e) => {
                  if (e.target.files?.length) void addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={locked}
                title={
                  modelCaps?.vision === false
                    ? "Attach text/PDF (this model has no vision)"
                    : "Attach files"
                }
                onClick={() => fileRef.current?.click()}
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Paperclip className="size-4" />
              </button>

              <PillMenu
                open={providerOpen}
                onOpenChange={(o) => {
                  setProviderOpen(o);
                  if (o) {
                    setModelOpen(false);
                    setReasonOpen(false);
                  }
                }}
                disabled={locked}
                label={providerLabel}
                ariaLabel="Provider"
                compact
              >
                {PROVIDERS.map((p) => (
                  <PillOption
                    key={p.value}
                    active={provider === p.value}
                    onSelect={() => {
                      onProviderChange(p.value);
                      setProviderOpen(false);
                    }}
                  >
                    {p.label}
                  </PillOption>
                ))}
              </PillMenu>

              <PillMenu
                open={modelOpen}
                onOpenChange={(o) => {
                  setModelOpen(o);
                  if (o) {
                    setProviderOpen(false);
                    setReasonOpen(false);
                    setModelQuery("");
                  }
                }}
                disabled={locked}
                label={modelLabel}
                ariaLabel="Model"
                wide
                compact
              >
                <div className="sticky top-0 border-b border-border/60 bg-popover p-1.5">
                  <input
                    value={modelQuery}
                    onChange={(e) => setModelQuery(e.target.value)}
                    placeholder="Search models…"
                    className="finn-search-input h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                    autoFocus
                  />
                </div>
                <div id={modelListId} className="max-h-56 overflow-y-auto py-1" role="listbox">
                  {filteredModels.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-muted-foreground">
                      {models.length === 0
                        ? "No models loaded: check Settings."
                        : "No matches."}
                    </div>
                  ) : cloud ? (
                    filteredModels.slice(0, 80).map((m) => (
                      <PillOption
                        key={m.id}
                        active={model === m.id}
                        onSelect={() => {
                          onModelChange(m.id);
                          setModelOpen(false);
                        }}
                      >
                        <span className="truncate">{m.label || m.id}</span>
                      </PillOption>
                    ))
                  ) : (
                    <>
                      {loaded.length ? (
                        <div className="px-2.5 py-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
                          Loaded
                        </div>
                      ) : null}
                      {loaded.slice(0, 60).map((m) => (
                        <PillOption
                          key={m.id}
                          active={model === m.id}
                          onSelect={() => {
                            onModelChange(m.id);
                            setModelOpen(false);
                          }}
                        >
                          <span className="truncate">{m.label || m.id}</span>
                        </PillOption>
                      ))}
                      {notLoaded.length ? (
                        <div className="px-2.5 py-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
                          Not loaded
                        </div>
                      ) : null}
                      {notLoaded.slice(0, 40).map((m) => (
                        <PillOption
                          key={m.id}
                          active={model === m.id}
                          muted
                          onSelect={() => {
                            onModelChange(m.id);
                            setModelOpen(false);
                          }}
                        >
                          <span className="truncate">{m.label || m.id}</span>
                        </PillOption>
                      ))}
                    </>
                  )}
                </div>
              </PillMenu>

              <PillMenu
                open={reasonOpen}
                onOpenChange={(o) => {
                  setReasonOpen(o);
                  if (o) {
                    setProviderOpen(false);
                    setModelOpen(false);
                  }
                }}
                disabled={locked}
                label={
                  <span className="inline-flex items-center gap-1">
                    <Brain className="size-3 opacity-70" />
                    {reasoning === "auto" ? "Auto" : reasoning}
                  </span>
                }
                ariaLabel="Reasoning"
                compact
              >
                {REASONING_EFFORTS.map((r) => (
                  <PillOption
                    key={r}
                    active={reasoning === r}
                    onSelect={() => {
                      onReasoningChange(r);
                      setReasonOpen(false);
                    }}
                  >
                    {r === "auto" ? "Auto" : r}
                  </PillOption>
                ))}
              </PillMenu>
            </div>

            {isRunning ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-destructive/15 px-3 text-sm font-medium text-destructive shadow-sm transition-colors hover:bg-destructive/30 hover:text-destructive"
              >
                <Square className="size-3 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSend}
                onClick={() => void submit()}
                className={cn(
                  "inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-all",
                  canSend
                    ? "cursor-pointer bg-primary text-primary-foreground shadow-sm hover:opacity-90"
                    : "cursor-not-allowed bg-muted text-muted-foreground opacity-50",
                )}
                aria-label="Send"
              >
                <SendHorizontal className="size-4" />
              </button>
            )}
          </div>
        </div>

        <p className="mt-2 px-1 text-center text-[0.68rem] text-muted-foreground/80">
          Enter to send · Shift+Enter for a new line
        </p>
      </div>
    </div>
  );
}

function PillMenu({
  open,
  onOpenChange,
  disabled,
  label,
  ariaLabel,
  wide,
  compact,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  label: React.ReactNode;
  ariaLabel: string;
  wide?: boolean;
  compact?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="relative min-w-0">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => onOpenChange(!open)}
        className={cn(
          "inline-flex h-8 max-w-[min(100%,11rem)] cursor-pointer items-center gap-0.5 rounded-full border border-border/60 bg-muted/35 font-medium text-foreground/90 transition-colors",
          compact ? "px-2.5 text-[0.7rem]" : "px-2.5 text-[0.75rem]",
          "hover:bg-muted/70 disabled:cursor-not-allowed disabled:opacity-50",
          open && "border-ring/40 bg-muted/70 ring-2 ring-ring/15",
        )}
      >
        <span className="truncate">{label}</span>
        <ChevronDown
          className={cn(
            "size-3.5 shrink-0 opacity-60 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open ? (
        <div
          className={cn(
            "absolute bottom-[calc(100%+6px)] left-0 z-50 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg",
            wide ? "w-[min(20rem,calc(100vw-2rem))]" : "min-w-[9.5rem]",
          )}
          role="listbox"
          aria-label={ariaLabel}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

function PillOption({
  active,
  muted,
  onSelect,
  children,
}: {
  active?: boolean;
  muted?: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer items-center px-3 py-1.5 text-left text-xs transition-colors",
        active ? "bg-accent text-accent-foreground" : "hover:bg-muted/70",
        muted && !active && "text-muted-foreground",
      )}
    >
      {children}
    </button>
  );
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("read failed"));
    reader.readAsDataURL(file);
  });
}
