import { ShimmerBlock } from "@/components/Shimmer";

export default function LoadingProjections() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-5 md:px-6 md:py-6 lg:px-8 lg:py-7">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-xl border border-border bg-card p-5"
          >
            <ShimmerBlock className="h-3.5 w-28 rounded" />
            <ShimmerBlock className="mt-3 h-8 w-32 rounded" />
            <ShimmerBlock className="mt-2 h-3 w-24 rounded" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-border bg-card p-5">
        <ShimmerBlock className="h-5 w-44 rounded" />
        <ShimmerBlock className="mt-4 h-64 w-full rounded-lg" />
      </div>
      <div className="rounded-xl border border-border bg-card p-5">
        <ShimmerBlock className="h-5 w-28 rounded" />
        <ShimmerBlock className="mt-4 h-16 w-full rounded-lg" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-5">
          <ShimmerBlock className="h-5 w-40 rounded" />
          <ShimmerBlock className="mt-4 h-52 w-full rounded-lg" />
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <ShimmerBlock className="h-5 w-36 rounded" />
          <ShimmerBlock className="mt-4 h-52 w-full rounded-lg" />
        </div>
      </div>
    </div>
  );
}
