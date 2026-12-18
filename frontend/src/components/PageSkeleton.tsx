"use client";

export function PageSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className="flex w-full flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <div className="h-3 w-36 animate-pulse rounded bg-[#DFD4BE]" />
          <div className="h-7 w-72 animate-pulse rounded bg-[#D7CAB0]" />
        </div>
        <div className="h-9 w-40 animate-pulse rounded-lg bg-[#DFD4BE]" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="h-72 animate-pulse rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 lg:col-span-8">
          <div className="h-4 w-40 rounded bg-[#E6DEC8]" />
          <div className="mt-4 h-52 rounded-lg bg-[#EDE5D4]" />
        </div>
        <div className="h-72 animate-pulse rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 lg:col-span-4">
          <div className="h-4 w-32 rounded bg-[#E6DEC8]" />
          <div className="mt-4 h-52 rounded-lg bg-[#EDE5D4]" />
        </div>
      </div>

      {rows > 1 ? (
        <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-56 animate-pulse rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4"
            >
              <div className="h-4 w-32 rounded bg-[#E6DEC8]" />
              <div className="mt-4 space-y-2.5">
                <div className="h-8 rounded bg-[#EDE5D4]" />
                <div className="h-8 rounded bg-[#EDE5D4]" />
                <div className="h-8 rounded bg-[#EDE5D4]" />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
