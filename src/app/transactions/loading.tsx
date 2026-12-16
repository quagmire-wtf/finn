export default function LoadingTransactions() {
  return (
    <div className="flex h-[calc(100svh-5rem)] min-h-[28rem]">
      <div className="flex min-w-0 flex-1 flex-col p-3">
        <div className="mb-3 h-9 w-full animate-pulse rounded-xl bg-muted" />
        <div className="mb-2 h-7 w-full animate-pulse rounded-lg bg-muted/70" />
        <div className="space-y-1">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="h-14 animate-pulse rounded-lg border bg-card" />
          ))}
        </div>
      </div>
    </div>
  );
}
