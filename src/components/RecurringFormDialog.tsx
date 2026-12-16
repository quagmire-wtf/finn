"use client";

import { useEffect, useState } from "react";
import { AccountPicker, type AccountOption } from "@/components/AccountPicker";
import { OrAccountMatch } from "@/components/OrMatchField";
import { Field } from "@/components/desk";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SimpleSelect } from "@/components/ui/simple-select";

export type RecurringFormValues = {
  name: string;
  match_min: string;
  match_max: string;
  accounts: string[];
  frequency: string;
  /** ± days around the next occurrence that still count as a match. */
  match_days: "1" | "2" | "3";
  icon: string;
};

export function emptyRecurringForm(): RecurringFormValues {
  return {
    name: "",
    match_min: "",
    match_max: "",
    accounts: [],
    frequency: "monthly",
    match_days: "2",
    icon: "🔁",
  };
}

/** Prefill an add form from a ledger row (±10% amount band). */
export function recurringFormFromTransaction(input: {
  title?: string | null;
  amount?: number | null;
  date?: string | null;
  account?: string | null;
}): RecurringFormValues {
  const abs = Math.abs(Number(input.amount) || 0);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const account = String(input.account || "").trim();
  return {
    name: String(input.title || "").trim(),
    match_min: abs > 0 ? String(round2(abs * 0.9)) : "",
    match_max: abs > 0 ? String(round2(abs * 1.1)) : "",
    accounts: account ? [account] : [],
    frequency: "monthly",
    match_days: "2",
    icon: "🔁",
  };
}

export function RecurringFormDialog({
  open,
  onOpenChange,
  mode = "add",
  editingId = null,
  initial,
  accounts = [],
  onAccountsChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode?: "add" | "edit";
  editingId?: number | null;
  initial: RecurringFormValues;
  accounts?: AccountOption[];
  onAccountsChange?: (next: AccountOption[]) => void;
  onSaved?: (result: { id: number | null; data: Record<string, unknown> }) => void;
}) {
  const [form, setForm] = useState<RecurringFormValues>(initial);
  const [formErr, setFormErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(initial);
    setFormErr("");
    setBusy(false);
  }, [open, initial]);

  const close = () => onOpenChange(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr("");
    const name = form.name.trim();
    const match_min = Number(form.match_min);
    const match_max = Number(form.match_max);
    if (!name) return setFormErr("Name is required.");
    if (
      !Number.isFinite(match_min) ||
      !Number.isFinite(match_max) ||
      form.match_min === "" ||
      form.match_max === ""
    ) {
      return setFormErr("Match amount range is required.");
    }
    if (match_min <= 0 || match_max <= 0) {
      return setFormErr("Match amounts must be greater than zero.");
    }
    if (match_min > match_max) {
      return setFormErr("Match min cannot exceed match max.");
    }

    const payload = {
      name,
      match_min,
      match_max,
      account: form.accounts,
      frequency: form.frequency,
      match_days: Number(form.match_days),
      // Server derives next_date from last matching payment + frequency.
      next_date: null,
      icon: form.icon,
    };

    setBusy(true);
    try {
      const res =
        mode === "edit" && editingId != null
          ? await fetch("/api/recurrings", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: editingId, ...payload }),
            })
          : await fetch("/api/recurrings", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
      const data = await res.json();
      if (!res.ok) {
        setFormErr(data.error || "Could not save.");
        return;
      }
      const id =
        mode === "edit" && editingId != null
          ? editingId
          : data.id
            ? Number(data.id)
            : null;
      close();
      onSaved?.({ id, data });
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else onOpenChange(true);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === "edit" ? "Edit recurring" : "Add a recurring"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void save(e)} className="grid gap-3">
          <div className="grid gap-3 rounded-xl border border-border p-3">
            <p className="text-sm font-medium">Match rule</p>
            <Field label="Title match">
              <Input
                className="h-9"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Title to match"
                required
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Amount from">
                <Input
                  className="h-9"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={form.match_min}
                  onChange={(e) => setForm({ ...form, match_min: e.target.value })}
                  placeholder="Min"
                  required
                />
              </Field>
              <Field label="Amount to">
                <Input
                  className="h-9"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={form.match_max}
                  onChange={(e) => setForm({ ...form, match_max: e.target.value })}
                  placeholder="Max"
                  required
                />
              </Field>
            </div>
            <Field label="Account match">
              <OrAccountMatch
                values={form.accounts}
                onChange={(next) => setForm({ ...form, accounts: next })}
                emptyLabel="Any account"
                colorByName={Object.fromEntries(accounts.map((a) => [a.name, a.color]))}
                addControl={
                  <AccountPicker
                    accounts={accounts}
                    accountName={null}
                    allowCreate={false}
                    emptyLabel="Add account"
                    trigger="field"
                    onPick={(acct) => {
                      if (!acct?.name) return;
                      const name = acct.name.trim();
                      if (!name) return;
                      setForm((prev) => {
                        if (prev.accounts.some((a) => a.toLowerCase() === name.toLowerCase())) {
                          return prev;
                        }
                        return { ...prev, accounts: [...prev.accounts, name] };
                      });
                      onAccountsChange?.(
                        accounts.some((a) => a.id === acct.id)
                          ? accounts
                          : [...accounts, acct].sort((a, b) => a.name.localeCompare(b.name)),
                      );
                    }}
                  />
                }
              />
            </Field>
            <Field label="Frequency">
              <SimpleSelect
                value={form.frequency}
                onValueChange={(v) => setForm({ ...form, frequency: v })}
                className="h-9"
                contentClassName="z-[130]"
                options={[
                  { value: "weekly", label: "Weekly" },
                  { value: "biweekly", label: "Bi-Weekly" },
                  { value: "monthly", label: "Monthly" },
                  { value: "annually", label: "Annually" },
                ]}
              />
            </Field>
            <Field label="Date match window">
              <SimpleSelect
                value={form.match_days}
                onValueChange={(v) =>
                  setForm({
                    ...form,
                    match_days: v === "1" || v === "3" ? v : "2",
                  })
                }
                className="h-9"
                contentClassName="z-[130]"
                options={[
                  { value: "1", label: "Within 1 day of occurrence" },
                  { value: "2", label: "Within 2 days of occurrence" },
                  { value: "3", label: "Within 3 days of occurrence" },
                ]}
              />
            </Field>
            <p className="text-xs text-muted-foreground">
              Next date is set automatically from the last matching payment and this
              frequency. The date window decides when a ledger payment still counts
              as that occurrence.
            </p>
          </div>
          {formErr ? <p className="text-sm text-bad">{formErr}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : mode === "edit" ? "Save" : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
