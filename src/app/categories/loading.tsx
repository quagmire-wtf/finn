export default function LoadingCategories() {
  return (
    <div className="flex h-[calc(100svh-5rem)] min-h-[28rem]">
      <div className="flex min-w-0 flex-1 flex-col p-4 md:p-5">
        <div className="mb-4 h-10 w-full animate-pulse rounded-xl bg-muted" />
        <div className="mb-4 h-24 animate-pulse rounded-2xl border bg-card" />
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-11 animate-pulse rounded-xl border bg-card" />
          ))}
        </div>
      </div>
    </div>
  );
}
