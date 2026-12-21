"use client";

import { useState } from "react";
import { Check, ChevronDown, RotateCcw, Save, Trash2 } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

export type WhatIfMenuSaved = {
  id: number;
  name: string;
  edited?: boolean;
};

export function WhatIfMenu({
  label,
  selected,
  saved,
  busy = false,
  canSave,
  canSaveAs,
  canReset,
  canDelete,
  onSelectBaseline,
  onSelectSaved,
  onSave,
  onSaveAs,
  onReset,
  onDelete,
}: {
  label: string;
  selected: "baseline" | "unsaved" | number;
  saved: WhatIfMenuSaved[];
  busy?: boolean;
  canSave: boolean;
  canSaveAs: boolean;
  canReset: boolean;
  canDelete: boolean;
  onSelectBaseline: () => void;
  onSelectSaved: (id: number) => void;
  onSave: () => void;
  onSaveAs: () => void;
  onReset: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={busy}
          aria-label="What-if menu"
          aria-haspopup="menu"
          className={cn(
            "inline-flex h-7 min-w-[9.25rem] max-w-[12.5rem] items-center justify-between gap-1.5 rounded-lg border border-input bg-background px-2 text-xs text-foreground outline-none transition-colors",
            "hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            "disabled:pointer-events-none disabled:opacity-50",
            open && "bg-muted",
          )}
        >
          <span className="min-w-0 truncate">{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-1.5">
        <div role="menu" aria-label="What-if menu" className="flex flex-col gap-0.5">
          <MenuPick
            checked={selected === "baseline"}
            disabled={busy}
            onClick={() => run(onSelectBaseline)}
          >
            Baseline
          </MenuPick>
          {selected === "unsaved" ? (
            <MenuPick checked disabled>
              Unsaved
            </MenuPick>
          ) : null}
          {saved.length > 0 ? (
            <div className="max-h-48 overflow-y-auto">
              {saved.map((item) => (
                <MenuPick
                  key={item.id}
                  checked={selected === item.id}
                  disabled={busy}
                  onClick={() => run(() => onSelectSaved(item.id))}
                >
                  {item.edited ? `${item.name} (edited)` : item.name}
                </MenuPick>
              ))}
            </div>
          ) : (
            <p className="px-2 py-1.5 text-[0.6875rem] text-muted-foreground">
              No saved what-ifs yet
            </p>
          )}
          <Separator className="my-1" />
          <MenuAction
            icon={Save}
            disabled={busy || !canSave}
            onClick={() => run(onSave)}
          >
            Save
          </MenuAction>
          <MenuAction
            icon={Save}
            disabled={busy || !canSaveAs}
            onClick={() => run(onSaveAs)}
          >
            Save as
          </MenuAction>
          <MenuAction
            icon={RotateCcw}
            disabled={busy || !canReset}
            onClick={() => run(onReset)}
          >
            Reset
          </MenuAction>
          <MenuAction
            icon={Trash2}
            disabled={busy || !canDelete}
            destructive
            onClick={() => run(onDelete)}
          >
            Delete
          </MenuAction>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MenuPick({
  checked,
  disabled,
  onClick,
  children,
}: {
  checked?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={!!checked}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none",
        "hover:bg-muted focus-visible:bg-muted",
        "disabled:pointer-events-none disabled:opacity-50",
        checked && "bg-accent text-accent-foreground",
      )}
    >
      <Check
        className={cn("size-3.5 shrink-0", checked ? "opacity-100" : "opacity-0")}
        aria-hidden
      />
      <span className="min-w-0 truncate">{children}</span>
    </button>
  );
}

function MenuAction({
  icon: Icon,
  disabled,
  destructive,
  onClick,
  children,
}: {
  icon: typeof Save;
  disabled?: boolean;
  destructive?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none",
        "hover:bg-muted focus-visible:bg-muted",
        "disabled:pointer-events-none disabled:opacity-40",
        destructive ? "text-bad" : "text-foreground",
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </button>
  );
}
