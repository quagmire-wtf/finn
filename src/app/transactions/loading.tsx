export default function LoadingTransactions() {
  return (
    <div className="flex h-[calc(100svh-5rem)] min-h-[28rem]">
      <div className="flex min-w-0 flex-1 flex-col p-3">
        <div className="finn-shimmer mb-3 h-9 w-full rounded-xl" />
        <div className="finn-shimmer mb-2 h-7 w-full rounded-lg" />
        <div className="space-y-1.5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="finn-shimmer h-14 rounded-lg border border-border/50" />
          ))}
        </div>
      </div>
    </div>
  );
}
