import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0F172A] p-6 text-xs text-[#F1F5F9]">
      <h1 className="font-mono-num text-xl font-bold text-[#E6DCC6]">404 · Route Not Found</h1>
      <p className="mt-2 text-[#94A3B8]">The requested control-tower page does not exist.</p>
      <Link
        href="/overview"
        className="mt-4 rounded border border-[#283548] bg-[#172033] px-4 py-2 font-medium text-[#E6DCC6] hover:border-[#E6DCC6]"
      >
        Return to Overview
      </Link>
    </div>
  );
}
