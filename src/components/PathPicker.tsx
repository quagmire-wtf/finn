"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronUp, Database, Folder } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Entry = {
  name: string;
  path: string;
  isDir: boolean;
  isDb: boolean;
};

type Root = { label: string; path: string };

export function PathPicker({
  onSelect,
  onCancel,
  className,
}: {
  onSelect: (dbPath: string) => void;
  onCancel?: () => void;
  className?: string;
}) {
  const [cwd, setCwd] = useState("");
  const [parent, setParent] = useState<string | null>(null);
  const [roots, setRoots] = useState<Root[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selectedDb, setSelectedDb] = useState<string | null>(null);
  const [newName, setNewName] = useState("settings.db");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (path?: string) => {
    setLoading(true);
    setErr("");
    setSelectedDb(null);
    try {
      const q = path ? `?path=${encodeURIComponent(path)}` : "";
      const res = await fetch(`/api/fs${q}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not list folder.");
      setCwd(data.path || "");
      setParent(data.parent ?? null);
      setRoots(data.roots || []);
      setEntries(data.entries || []);
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!onCancel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const confirmExisting = () => {
    if (!selectedDb) return;
    onSelect(selectedDb);
  };

  const confirmCreate = async () => {
    setErr("");
    const res = await fetch("/api/fs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ create: true, path: cwd, fileName: newName }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not create path.");
      return;
    }
    onSelect(String(data.dbPath));
  };

  return (
    <div className={cn("grid gap-4 rounded-2xl border border-border bg-background/60 p-4", className)}>
      <div className="flex flex-wrap gap-2">
        {roots.map((r) => (
          <Button
            key={r.path}
            type="button"
            size="sm"
            variant={cwd === r.path ? "default" : "outline"}
            className="h-9 px-3 text-sm"
            onClick={() => void load(r.path)}
          >
            {r.label}
          </Button>
        ))}
      </div>

      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        {parent ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-9"
            onClick={() => void load(parent)}
            aria-label="Up"
          >
            <ChevronUp className="size-5" />
          </Button>
        ) : null}
        <span className="min-w-0 truncate font-mono text-[0.95rem]" title={cwd}>
          {cwd || "…"}
        </span>
      </div>

      <div className="max-h-72 overflow-y-auto rounded-xl border border-border bg-card">
        {loading ? (
          <p className="p-4 text-base text-muted-foreground">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="p-4 text-base text-muted-foreground">Empty folder</p>
        ) : (
          <ul>
            {entries.map((e) => (
              <li key={e.path}>
                <button
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-3 text-left text-base hover:bg-muted/50",
                    selectedDb === e.path && "bg-accent/50",
                  )}
                  onClick={() => {
                    if (e.isDir) void load(e.path);
                    else setSelectedDb(e.path);
                  }}
                  onDoubleClick={() => {
                    if (e.isDir) void load(e.path);
                    else onSelect(e.path);
                  }}
                >
                  {e.isDir ? (
                    <Folder className="size-5 shrink-0 text-muted-foreground" />
                  ) : (
                    <Database className="size-5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate font-medium">{e.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-3 rounded-xl border border-dashed border-border p-4">
        <p className="text-base font-medium">Or create a new database in this folder</p>
        <Input
          className="h-12 font-mono text-base"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="finn.db"
        />
        <Button type="button" variant="outline" className="h-11 text-base" onClick={() => void confirmCreate()}>
          Use new file
        </Button>
      </div>

      {err ? <p className="text-base text-bad">{err}</p> : null}

      <div className="flex justify-end gap-2">
        {onCancel ? (
          <Button type="button" variant="ghost" className="h-11 text-base" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="button" className="h-11 px-5 text-base" disabled={!selectedDb} onClick={confirmExisting}>
          Open selected
        </Button>
      </div>
    </div>
  );
}
