import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function Panel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-xl border border-border bg-card p-5 text-card-foreground shadow-[0_1px_2px_rgba(16,24,40,0.03)]",
        className,
      )}
    >
      {children}
    </section>
  );
}

/** Soft gradient shimmer for loading copy (see `.finn-text-shimmer` in globals.css). */
export function ShimmerText({
  children = "Loading…",
  className,
  as: Tag = "span",
}: {
  children?: React.ReactNode;
  className?: string;
  as?: "span" | "p" | "div";
}) {
  return <Tag className={cn("finn-text-shimmer", className)}>{children}</Tag>;
}

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label className="text-[0.6875rem] font-medium tracking-wide text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}
