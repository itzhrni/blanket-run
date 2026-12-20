export function CardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-24 animate-pulse rounded-2xl bg-slate-200/80 p-4"
        >
          <div className="h-4 w-1/2 rounded bg-slate-300/80" />
          <div className="mt-3 h-3 w-3/4 rounded bg-slate-300/60" />
          <div className="mt-2 h-3 w-1/3 rounded bg-slate-300/60" />
        </div>
      ))}
    </div>
  );
}

export function MapSkeleton() {
  return (
    <div className="flex h-[420px] w-full animate-pulse items-center justify-center rounded-2xl bg-slate-200 text-sm font-medium text-slate-500">
      Loading Delhi map...
    </div>
  );
}
