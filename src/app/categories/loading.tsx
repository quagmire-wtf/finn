export default function LoadingCategories() {
  return (
    <div className="flex h-[calc(100svh-5rem)] min-h-[28rem]">
      <div className="flex min-w-0 flex-1 flex-col p-4 md:p-5">
        <div className="finn-shimmer mb-4 h-10 w-full rounded-xl" />
        <div className="finn-shimmer mb-4 h-24 rounded-2xl border border-border/60" />
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="finn-shimmer h-11 rounded-xl border border-border/50" />
          ))}
        </div>
      </div>
    </div>
  );
}
