export default function LoadingDashboard() {
  return (
    <div className="p-4 md:p-6 lg:p-8">
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <div className="h-6 w-40 animate-pulse rounded bg-muted" />
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="h-56 animate-pulse rounded-2xl border bg-card" />
          <div className="h-56 animate-pulse rounded-2xl border bg-card" />
        </div>
        <div className="h-80 animate-pulse rounded-2xl border bg-card" />
      </div>
    </div>
  );
}
