import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0B1220] p-6 text-xs text-[#E8ECF4]">
      <h1 className="font-mono-num text-xl font-bold text-[#F3EAD7]">404 · Route Not Found</h1>
      <p className="mt-2 text-[#8A97B0]">The requested control-tower page does not exist.</p>
      <Link
        href="/overview"
        className="mt-4 rounded border border-[#24304A] bg-[#121A2B] px-4 py-2 font-medium text-[#F3EAD7] hover:border-[#F3EAD7]"
      >
        Return to Overview
      </Link>
    </div>
  );
}
