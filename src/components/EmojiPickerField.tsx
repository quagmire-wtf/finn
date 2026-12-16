"use client";

import { useState } from "react";
import {
  EmojiPicker as EmojiPickerPrimitive,
  type EmojiPickerListCategoryHeaderProps,
  type EmojiPickerListEmojiProps,
  type EmojiPickerListRowProps,
} from "frimousse";
import { LoaderIcon, SearchIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

function Row({ children, ...props }: EmojiPickerListRowProps) {
  return (
    <div {...props} className="scroll-my-1.5 flex justify-start px-1.5" data-slot="emoji-picker-row">
      {children}
    </div>
  );
}

function EmojiButton({ emoji, className, ...props }: EmojiPickerListEmojiProps) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "flex size-8 items-center justify-center rounded-md text-lg data-[active]:bg-accent",
        className,
      )}
      data-slot="emoji-picker-emoji"
    >
      {emoji.emoji}
    </button>
  );
}

function CategoryHeader({ category, ...props }: EmojiPickerListCategoryHeaderProps) {
  return (
    <div
      {...props}
      className="bg-popover px-3 pt-3 pb-1.5 text-[0.6875rem] font-semibold tracking-wide text-muted-foreground"
      data-slot="emoji-picker-category-header"
    >
      {category.label}
    </div>
  );
}

export function EmojiPickerField({
  value,
  onChange,
  className,
  triggerClassName,
  disabled,
  "aria-label": ariaLabel = "Pick emoji",
}: {
  value: string;
  onChange: (emoji: string) => void;
  className?: string;
  triggerClassName?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          title={ariaLabel}
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-lg leading-none outline-none transition-colors hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
            triggerClassName,
            className,
          )}
        >
          <span aria-hidden>{value || "📦"}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto overflow-hidden p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <EmojiPickerPrimitive.Root
          className="isolate flex h-[22rem] w-[20rem] flex-col bg-popover"
          onEmojiSelect={(emoji) => {
            onChange(emoji.emoji);
            setOpen(false);
          }}
        >
          <div className="flex h-10 items-center gap-2 border-b border-border px-3">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
            <EmojiPickerPrimitive.Search
              placeholder="Search emoji…"
              className="finn-search-input h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <EmojiPickerPrimitive.Viewport className="relative flex-1 outline-none">
            <EmojiPickerPrimitive.Loading className="absolute inset-0 flex items-center justify-center text-muted-foreground">
              <LoaderIcon className="size-4 animate-spin" />
            </EmojiPickerPrimitive.Loading>
            <EmojiPickerPrimitive.Empty className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
              No emoji found.
            </EmojiPickerPrimitive.Empty>
            <EmojiPickerPrimitive.List
              className="select-none pb-1.5"
              components={{
                Row,
                Emoji: EmojiButton,
                CategoryHeader,
              }}
            />
          </EmojiPickerPrimitive.Viewport>
          <div className="flex min-w-0 items-center gap-2 border-t border-border px-3 py-2 text-sm text-muted-foreground">
            <EmojiPickerPrimitive.ActiveEmoji>
              {({ emoji }) =>
                emoji ? (
                  <>
                    <span className="text-base leading-none">{emoji.emoji}</span>
                    <span className="min-w-0 truncate capitalize">{emoji.label}</span>
                  </>
                ) : (
                  <span>Select an emoji…</span>
                )
              }
            </EmojiPickerPrimitive.ActiveEmoji>
          </div>
        </EmojiPickerPrimitive.Root>
      </PopoverContent>
    </Popover>
  );
}
